package com.jinyi.mpsdebug

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import com.didi.dimina.core.MiniApp
import com.didi.dimina.engine.qjs.JSValue
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import kotlin.concurrent.thread

data class DebugServerState(
    val status: String,
    val port: Int,
    val token: String,
    val error: String? = null,
)

object DebugRuntime {
    const val DEFAULT_WS_PORT = 39080
    private const val TAG = "MpsDebug"

    lateinit var appContext: Context
        private set

    @Volatile
    private var activityRef: WeakReference<Activity>? = null
    @Volatile
    private var foregroundActivityRef: WeakReference<Activity>? = null
    private val generation = AtomicLong(0)
    private val commandExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "mpsdebug-commands").apply { isDaemon = true }
    }

    @Volatile
    private var server: DebugWsServer? = null

    @Volatile
    var currentPort: Int = -1
        private set

    @Volatile
    var currentToken: String = ""
        private set

    @Volatile
    var lastInstalled: InstalledApp? = null
        private set

    @Volatile
    var uiListener: (() -> Unit)? = null

    fun init(context: Context) {
        appContext = context.applicationContext
    }

    fun generateToken(): String = UUID.randomUUID().toString().replace("-", "")

    fun attachActivity(activity: Activity) {
        activityRef = WeakReference(activity)
    }

    fun detachActivity(activity: Activity) {
        if (activityRef?.get() === activity) {
            activityRef = null
        }
    }

    private fun currentActivity(): Activity? {
        val activity = activityRef?.get()
        return if (activity != null && !activity.isDestroyed) activity else null
    }

    fun updateForegroundActivity(activity: Activity) {
        foregroundActivityRef = WeakReference(activity)
    }

    private fun foregroundActivity(): Activity? {
        val activity = foregroundActivityRef?.get()
        return if (activity != null && !activity.isDestroyed) activity else null
    }

    fun startServer(requestedPort: Int, token: String, onState: (DebugServerState) -> Unit) {
        val gen = generation.incrementAndGet()
        val previous = server
        server = null
        currentPort = -1
        currentToken = token
        previous?.stop()

        val portToUse = if (requestedPort > 0) requestedPort else DEFAULT_WS_PORT
        val notify: (DebugServerState) -> Unit = { state ->
            Handler(Looper.getMainLooper()).post { onState(state) }
        }

        thread(start = true, isDaemon = true, name = "mpsdebug-ws-start") {
            try {
                val ws = DebugWsServer(portToUse, token, createEvents(gen))
                val actualPort = ws.start()
                synchronized(this) {
                    if (generation.get() != gen) {
                        ws.stop()
                        return@thread
                    }
                    server = ws
                    currentPort = actualPort
                    currentToken = token
                }
                Log.i(TAG, "MPSDEBUG_WS_READY port=$actualPort")
                emitHostLog("info", "WS server ready on 127.0.0.1:$actualPort")
                notify(DebugServerState("running", actualPort, token))
            } catch (error: Throwable) {
                if (generation.get() == gen) {
                    server = null
                    currentPort = -1
                }
                Log.e(TAG, "WS server start failed", error)
                notify(DebugServerState("error", 0, token, error.message ?: "start failed"))
            }
        }
    }

    fun stopServer() {
        generation.incrementAndGet()
        val old = server
        server = null
        currentPort = -1
        old?.stop()
    }

    private fun createEvents(gen: Long): DebugWsServer.Events {
        return object : DebugWsServer.Events {
            override fun helloPayload(): JSONObject = buildHelloPayload()

            override fun onMessage(message: JSONObject) {
                if (generation.get() != gen) return
                commandExecutor.execute {
                    if (generation.get() != gen) return@execute
                    handleMessage(gen, message)
                }
            }

            override fun onClientDisconnected() {
                if (generation.get() == gen) {
                    emitHostLog("info", "debug client disconnected")
                }
            }
        }
    }

    fun openInstalledApp(activity: Activity, app: InstalledApp, onError: ((String) -> Unit)? = null) {
        commandExecutor.execute {
            try {
                val installed = DebugPackageInstaller.startInstalled(
                    context = activity.applicationContext,
                    activity = activity,
                    appId = app.appId,
                    pathOverride = app.path.trim().ifEmpty { null },
                )
                lastInstalled = installed
                notifyUiChanged()
            } catch (error: Throwable) {
                Log.e(TAG, "open installed app failed", error)
                emitHostLog("error", "进入小程序失败：${error.message}")
                onError?.let { callback ->
                    Handler(Looper.getMainLooper()).post { callback(error.message ?: "启动失败") }
                }
            }
        }
    }

    private fun buildHelloPayload(): JSONObject {
        val abi = Build.SUPPORTED_ABIS.firstOrNull().orEmpty()
        return JSONObject().apply {
            put("type", "hello_ok")
            put("protocol", 1)
            put("app", "mpsdebug")
            put("version", BuildConfig.VERSION_NAME)
            put("device", JSONObject().apply {
                put("brand", Build.BRAND)
                put("model", Build.MODEL)
                put("system", Build.VERSION.RELEASE)
                put("sdk", Build.VERSION.SDK_INT)
                put("abi", abi)
            })
            put("capabilities", JSONObject().apply {
                put("debugger", false)
                put("packages", true)
                put("console", JSONArray().put("logcat").put("webview-cdp"))
            })
            put("mockSession", JSONObject().apply {
                put("loggedIn", MockSessionStore.loggedIn)
                put("userName", if (MockSessionStore.loggedIn) MockSessionStore.currentUser.name else "")
                put("workCode", if (MockSessionStore.loggedIn) MockSessionStore.currentUser.workCode else "")
            })
        }
    }

    private fun handleMessage(gen: Long, message: JSONObject) {
        val type = message.optString("type")
        val requestId = if (message.has("requestId")) message.opt("requestId") else null
        when (type) {
            "state" -> handleState(gen, requestId)
            "package_install" -> handlePackageInstall(gen, requestId, message)
            "app_start" -> handleAppStart(gen, requestId, message)
            "app_stop" -> handleAppStop(gen, requestId, message)
            "service_eval" -> handleServiceEval(gen, requestId, message)
            "render_eval" -> handleRenderEval(gen, requestId, message)
            "mock_user" -> handleMockUser(gen, requestId, message)
            else -> sendError(gen, requestId, type, "unknown command: $type")
        }
    }

    private fun handleState(gen: Long, requestId: Any?) {
        val payload = JSONObject().apply {
            put("type", "state_result")
            put("ok", true)
            put("wsPort", currentPort)
            put("mockSession", JSONObject().apply {
                put("loggedIn", MockSessionStore.loggedIn)
                put("userName", MockSessionStore.currentUser.name)
                put("workCode", MockSessionStore.currentUser.workCode)
                put("token", if (MockSessionStore.loggedIn) MockSessionStore.currentUser.token else "")
                put("baseUrl", MockSessionStore.baseUrl)
                put("apiEnv", MockSessionStore.apiEnv)
            })
            lastInstalled?.let { app ->
                put("installedApp", JSONObject().apply {
                    put("appId", app.appId)
                    put("name", app.name)
                    put("path", app.path)
                    put("versionCode", app.versionCode)
                    put("versionName", app.versionName)
                    put("buildId", app.buildId)
                })
            }
        }
        send(gen, withRequestId(payload, requestId))
    }

    private fun handlePackageInstall(gen: Long, requestId: Any?, message: JSONObject) {
        val appId = message.optString("appId").trim()
        val zipBase64 = message.optString("zipBase64")
        if (appId.isEmpty()) {
            sendError(gen, requestId, "package_install", "appId is required")
            return
        }
        if (zipBase64.isEmpty()) {
            sendError(gen, requestId, "package_install", "zipBase64 is required")
            return
        }
        val activity = currentActivity()
        if (activity == null) {
            sendError(gen, requestId, "package_install", "host activity is not available")
            return
        }
        val bytes = try {
            Base64.decode(zipBase64, Base64.DEFAULT)
        } catch (error: Throwable) {
            sendError(gen, requestId, "package_install", "invalid zipBase64: ${error.message}")
            return
        }
        val request = DebugPackageRequest(
            appId = appId,
            name = message.optString("name", "").trim(),
            path = message.optString("path", "").trim(),
            versionCode = message.optInt("versionCode", 1),
            versionName = message.optString("versionName", "debug").trim(),
            buildId = message.optString("buildId", "").trim(),
            zipBytes = bytes,
        )
        emitHostLog("info", "installing $appId (${request.buildId.ifBlank { "no-build-id" }})")
        try {
            val installed = DebugPackageInstaller.installAndStart(appContext, activity, request)
            lastInstalled = installed
            notifyUiChanged()
            send(
                gen,
                withRequestId(
                    JSONObject().apply {
                        put("type", "package_install_result")
                        put("ok", true)
                        put("appId", installed.appId)
                        put("name", installed.name)
                        put("path", installed.path)
                        put("versionCode", installed.versionCode)
                        put("versionName", installed.versionName)
                        put("buildId", installed.buildId)
                        put("storagePreserved", true)
                    },
                    requestId,
                ),
            )
        } catch (error: Throwable) {
            Log.e(TAG, "package install failed", error)
            sendError(gen, requestId, "package_install", error.message ?: "install failed")
        }
    }

    private fun handleAppStart(gen: Long, requestId: Any?, message: JSONObject) {
        val appId = message.optString("appId").trim().ifEmpty { lastInstalled?.appId.orEmpty() }
        if (appId.isEmpty()) {
            sendError(gen, requestId, "app_start", "appId is required")
            return
        }
        val activity = currentActivity()
        if (activity == null) {
            sendError(gen, requestId, "app_start", "host activity is not available")
            return
        }
        val pathOverride = message.optString("path").trim().ifEmpty { null }
        try {
            val installed = DebugPackageInstaller.startInstalled(appContext, activity, appId, pathOverride)
            lastInstalled = installed
            notifyUiChanged()
            send(
                gen,
                withRequestId(
                    JSONObject().apply {
                        put("type", "app_start_result")
                        put("ok", true)
                        put("appId", installed.appId)
                        put("path", installed.path)
                    },
                    requestId,
                ),
            )
        } catch (error: Throwable) {
            sendError(gen, requestId, "app_start", error.message ?: "start failed")
        }
    }

    private fun handleServiceEval(gen: Long, requestId: Any?, message: JSONObject) {
        val script = message.optString("script")
        if (script.isBlank()) {
            sendError(gen, requestId, "service_eval", "script is required")
            return
        }
        val appId = message.optString("appId").trim().ifEmpty { lastInstalled?.appId.orEmpty() }
        val core = if (appId.isBlank()) null else MiniApp.getInstance().peekJsCore(appId)
        if (core == null) {
            sendError(gen, requestId, "service_eval", "service runtime is not running for ${appId.ifBlank { "unknown app" }}")
            return
        }
        try {
            val value = core.evaluate(script)
            if (value.type == JSValue.Type.ERROR) {
                sendError(gen, requestId, "service_eval", value.errorMessage ?: "service eval failed")
                return
            }
            send(
                gen,
                withRequestId(
                    JSONObject().apply {
                        put("type", "eval_result")
                        put("ok", true)
                        put("value", value.toString())
                    },
                    requestId,
                ),
            )
        } catch (error: Throwable) {
            Log.e(TAG, "service eval failed", error)
            sendError(gen, requestId, "service_eval", error.message ?: "service eval failed")
        }
    }

    private fun handleRenderEval(gen: Long, requestId: Any?, message: JSONObject) {
        val script = message.optString("script")
        if (script.isBlank()) {
            sendError(gen, requestId, "render_eval", "script is required")
            return
        }
        val activity = foregroundActivity() ?: currentActivity()
        if (activity == null) {
            sendError(gen, requestId, "render_eval", "host activity is not available")
            return
        }
        try {
            val value = RenderInspector.evaluate(activity, script)
            send(
                gen,
                withRequestId(
                    JSONObject().apply {
                        put("type", "eval_result")
                        put("ok", true)
                        put("value", value)
                    },
                    requestId,
                ),
            )
        } catch (error: Throwable) {
            Log.e(TAG, "render eval failed", error)
            sendError(gen, requestId, "render_eval", error.message ?: "render eval failed")
        }
    }

    private fun handleMockUser(gen: Long, requestId: Any?, message: JSONObject) {
        val payload = message.optJSONObject("user")
        if (payload == null) {
            sendError(gen, requestId, "mock_user", "user is required")
            return
        }
        val userName = payload.optString("userName").trim()
        val workCode = payload.optString("workCode").trim()
        val name = payload.optString("name").trim().ifEmpty { userName.ifEmpty { workCode } }
        if (name.isBlank() && workCode.isBlank()) {
            sendError(gen, requestId, "mock_user", "user name is required")
            return
        }
        val user = MockUser(
            id = payload.optLong("id", 0L),
            name = name,
            workCode = workCode.ifEmpty { userName },
            position = payload.optString("position").trim(),
            departmentId = payload.optLong("departmentId", 0L),
            departmentNumber = payload.optString("departmentNumber").trim(),
            departmentName = payload.optString("departmentName").trim(),
            token = payload.optString("token"),
            userName = userName.ifEmpty { name },
            avatar = payload.optString("avatar").trim(),
        )
        MockSessionStore.applyExternalUser(user)
        val baseUrl = payload.optString("baseUrl").trim()
        if (baseUrl.isNotEmpty()) MockSessionStore.baseUrl = baseUrl
        send(
            gen,
            withRequestId(
                JSONObject().apply {
                    put("type", "mock_user_result")
                    put("ok", true)
                    put("mockSession", JSONObject().apply {
                        put("loggedIn", MockSessionStore.loggedIn)
                        put("userName", MockSessionStore.currentUser.name)
                        put("workCode", MockSessionStore.currentUser.workCode)
                    })
                },
                requestId,
            ),
        )
        notifyUiChanged()
    }

    private fun handleAppStop(gen: Long, requestId: Any?, message: JSONObject) {
        val appId = message.optString("appId").trim().ifEmpty { lastInstalled?.appId.orEmpty() }
        if (appId.isEmpty()) {
            sendError(gen, requestId, "app_stop", "appId is required")
            return
        }
        val activity = currentActivity()
        if (activity == null) {
            sendError(gen, requestId, "app_stop", "host activity is not available")
            return
        }
        val closed = DebugPackageInstaller.stopCurrent(activity, appId)
        send(
            gen,
            withRequestId(
                JSONObject().apply {
                    put("type", "app_stop_result")
                    put("ok", true)
                    put("appId", appId)
                    put("closed", closed)
                },
                requestId,
            ),
        )
    }

    private fun withRequestId(json: JSONObject, requestId: Any?): JSONObject {
        if (requestId != null) json.put("requestId", requestId)
        return json
    }

    private fun send(gen: Long, message: JSONObject) {
        if (generation.get() != gen) return
        server?.send(message)
    }

    private fun sendError(gen: Long, requestId: Any?, requestType: String, message: String) {
        send(
            gen,
            withRequestId(
                JSONObject().apply {
                    put("type", "error")
                    put("ok", false)
                    put("requestType", requestType)
                    put("message", message)
                },
                requestId,
            ),
        )
    }

    fun emitHostLog(level: String, text: String) {
        when (level) {
            "error" -> Log.e(TAG, text)
            "warn" -> Log.w(TAG, text)
            else -> Log.i(TAG, text)
        }
        server?.send(
            JSONObject().apply {
                put("type", "log")
                put("source", "host")
                put("level", level)
                put("ts", System.currentTimeMillis())
                put("text", text)
            },
        )
    }

    private fun notifyUiChanged() {
        Handler(Looper.getMainLooper()).post {
            uiListener?.invoke()
        }
    }
}
