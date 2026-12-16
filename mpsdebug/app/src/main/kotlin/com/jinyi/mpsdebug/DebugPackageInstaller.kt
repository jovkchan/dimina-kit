package com.jinyi.mpsdebug

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import com.didi.dimina.Dimina
import com.didi.dimina.bean.MiniProgram
import com.didi.dimina.common.VersionUtils
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.zip.ZipInputStream

data class DebugPackageRequest(
    val appId: String,
    val name: String,
    val path: String,
    val versionCode: Int,
    val versionName: String,
    val buildId: String,
    val zipBytes: ByteArray,
)

data class InstalledApp(
    val appId: String,
    val name: String,
    val path: String,
    val versionCode: Int,
    val versionName: String,
    val buildId: String,
)

object DebugPackageInstaller {
    private const val MAX_PACKAGE_BYTES = 256L * 1024 * 1024
    private const val MAX_ENTRIES = 10_000
    private val REQUIRED_PATHS = listOf("main/app-config.json", "main/logic.js")

    private val installLock = Any()

    fun installAndStart(
        context: Context,
        activity: Activity,
        request: DebugPackageRequest,
    ): InstalledApp = synchronized(installLock) {
        validateAppId(request.appId)
        if (request.zipBytes.isEmpty()) {
            throw IOException("package zip is empty")
        }
        if (request.zipBytes.size.toLong() > MAX_PACKAGE_BYTES) {
            throw IOException("package zip is too large")
        }

        val appId = request.appId.trim()
        val name = request.name.trim().ifBlank { appId }
        val versionCode = request.versionCode.takeIf { it > 0 } ?: 1
        val versionName = request.versionName.trim().ifBlank { "debug" }
        val staged = extractPackage(context, appId, request, name, versionCode, versionName)

        try {
            uninstallExisting(appId)
            val jsappRoot = File(context.filesDir, "jsapp").apply { mkdirs() }
            val target = File(jsappRoot, appId)
            if (target.exists() && !target.deleteRecursively()) {
                throw IOException("failed to delete existing package for $appId")
            }
            if (!staged.renameTo(target)) {
                copyDirectory(staged, target)
                staged.deleteRecursively()
            }

            VersionUtils.setAppVersion(appId, versionCode)
            startOnMain(activity, buildMiniProgram(appId, name, request.path, versionCode, versionName))
            emitHost("info", "started $appId (${versionName}/${versionCode})")
        } catch (error: Throwable) {
            staged.deleteRecursively()
            throw error
        }

        InstalledApp(
            appId = appId,
            name = name,
            path = request.path.trim(),
            versionCode = versionCode,
            versionName = versionName,
            buildId = request.buildId,
        )
    }

    fun startInstalled(
        context: Context,
        activity: Activity,
        appId: String,
        pathOverride: String?,
    ): InstalledApp = synchronized(installLock) {
        val normalized = appId.trim()
        validateAppId(normalized)
        val packageDir = File(context.filesDir, "jsapp/$normalized")
        if (!File(packageDir, "main/app-config.json").isFile || !File(packageDir, "main/logic.js").isFile) {
            throw IOException("no installed debug package for $normalized")
        }

        val config = readRootConfig(packageDir)
        val name = config.optString("name").trim().ifBlank { normalized }
        val versionCode = config.optInt("versionCode", 1).takeIf { it > 0 }
            ?: VersionUtils.getAppVersion(normalized).takeIf { it > 0 }
            ?: 1
        val versionName = config.optString("versionName").trim().ifBlank { "debug" }
        val path = pathOverride?.trim()?.takeIf { it.isNotEmpty() }
            ?: config.optString("path").trim()

        VersionUtils.setAppVersion(normalized, versionCode)
        startOnMain(activity, buildMiniProgram(normalized, name, path, versionCode, versionName))
        emitHost("info", "restarted $normalized")

        InstalledApp(
            appId = normalized,
            name = name,
            path = path,
            versionCode = versionCode,
            versionName = versionName,
            buildId = config.optString("buildId", ""),
        )
    }

    fun stopCurrent(activity: Activity, appId: String): Boolean {
        val normalized = appId.trim()
        if (normalized.isEmpty()) return false
        val latch = CountDownLatch(1)
        val result = AtomicBoolean(false)
        Handler(Looper.getMainLooper()).post {
            try {
                result.set(Dimina.getInstance().closeMiniProgram(normalized))
            } catch (error: Throwable) {
                DebugRuntime.emitHostLog("warn", "closeMiniProgram failed: ${error.message}")
            } finally {
                latch.countDown()
            }
        }
        if (!latch.await(5, TimeUnit.SECONDS)) return false
        return result.get()
    }

    private fun extractPackage(
        context: Context,
        appId: String,
        request: DebugPackageRequest,
        name: String,
        versionCode: Int,
        versionName: String,
    ): File {
        val jsappRoot = File(context.filesDir, "jsapp").apply { mkdirs() }
        val staging = File(jsappRoot, ".debug-staging-$appId-${UUID.randomUUID()}")
        if (!staging.mkdirs()) throw IOException("failed to create staging directory")

        try {
            var entryCount = 0
            var totalBytes = 0L
            val canonicalStaging = staging.canonicalFile
            ZipInputStream(ByteArrayInputStream(request.zipBytes)).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    entryCount += 1
                    if (entryCount > MAX_ENTRIES) throw IOException("package has too many entries")
                    val normalized = entry.name.replace('\\', '/')
                    if (normalized.isBlank()) {
                        zip.closeEntry()
                        continue
                    }
                    val targetFile = File(staging, normalized).canonicalFile
                    if (!targetFile.path.startsWith(canonicalStaging.path + File.separator)) {
                        throw IOException("invalid zip entry: ${entry.name}")
                    }
                    if (entry.isDirectory) {
                        targetFile.mkdirs()
                        zip.closeEntry()
                        continue
                    }
                    targetFile.parentFile?.mkdirs()
                    targetFile.outputStream().use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val read = zip.read(buffer)
                            if (read <= 0) break
                            totalBytes += read
                            if (totalBytes > MAX_PACKAGE_BYTES) {
                                throw IOException("package content is too large")
                            }
                            output.write(buffer, 0, read)
                        }
                    }
                    zip.closeEntry()
                }
            }

            REQUIRED_PATHS.forEach { relative ->
                if (!File(staging, relative).isFile) {
                    throw IOException("package missing required file: $relative")
                }
            }

            File(staging, "config.json").writeText(
                JSONObject().apply {
                    put("appId", appId)
                    put("name", name)
                    put("path", request.path.trim())
                    put("versionCode", versionCode)
                    put("versionName", versionName)
                    if (request.buildId.isNotBlank()) put("buildId", request.buildId)
                }.toString(),
            )
            return staging
        } catch (error: Throwable) {
            staging.deleteRecursively()
            throw error
        }
    }

    private fun uninstallExisting(appId: String) {
        val latch = CountDownLatch(1)
        val resultRef = AtomicReference<Result<Unit>?>(null)
        Handler(Looper.getMainLooper()).post {
            try {
                Dimina.getInstance().uninstallMiniProgram(appId, false) { result ->
                    resultRef.set(result)
                    latch.countDown()
                }
            } catch (error: Throwable) {
                resultRef.set(Result.failure(error))
                latch.countDown()
            }
        }
        if (!latch.await(20, TimeUnit.SECONDS)) {
            throw IOException("timed out stopping mini program $appId")
        }
        val result = resultRef.get() ?: throw IOException("missing uninstall result for $appId")
        if (result.isFailure) {
            throw IOException(
                "failed to uninstall mini program $appId: ${result.exceptionOrNull()?.message}",
                result.exceptionOrNull(),
            )
        }
    }

    private fun startOnMain(activity: Activity, miniProgram: MiniProgram) {
        val latch = CountDownLatch(1)
        val errorRef = AtomicReference<Throwable?>(null)
        Handler(Looper.getMainLooper()).post {
            try {
                if (activity.isDestroyed) {
                    throw IllegalStateException("host activity is destroyed")
                }
                Dimina.getInstance().startMiniProgram(activity, miniProgram)
            } catch (error: Throwable) {
                errorRef.set(error)
            } finally {
                latch.countDown()
            }
        }
        if (!latch.await(10, TimeUnit.SECONDS)) {
            throw IOException("timed out starting mini program")
        }
        errorRef.get()?.let { throw IOException("failed to start mini program: ${it.message}", it) }
    }

    private fun buildMiniProgram(
        appId: String,
        name: String,
        path: String,
        versionCode: Int,
        versionName: String,
    ): MiniProgram = MiniProgram(
        appId = appId,
        name = name,
        root = true,
        path = path.trim().ifBlank { null },
        versionCode = versionCode,
        versionName = versionName,
        updateManifestUrl = "",
    )

    private fun readRootConfig(packageDir: File): JSONObject {
        val file = File(packageDir, "config.json")
        if (!file.isFile) return JSONObject()
        return try {
            JSONObject(file.readText())
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun validateAppId(appId: String) {
        require(appId.isNotBlank()) { "appId is required" }
        require(appId != "." && appId != ".." && appId != ".pending") { "invalid appId" }
        require(!appId.contains('/') && !appId.contains('\\') && !appId.contains('\u0000')) { "invalid appId" }
    }

    private fun copyDirectory(source: File, target: File) {
        if (!source.isDirectory) throw IOException("source directory does not exist: ${source.path}")
        target.mkdirs()
        source.listFiles()?.forEach { child ->
            val destination = File(target, child.name)
            if (child.isDirectory) {
                copyDirectory(child, destination)
            } else {
                child.inputStream().use { input ->
                    destination.outputStream().use { output -> input.copyTo(output) }
                }
            }
        }
    }

    private fun emitHost(level: String, message: String) {
        DebugRuntime.emitHostLog(level, message)
    }
}
