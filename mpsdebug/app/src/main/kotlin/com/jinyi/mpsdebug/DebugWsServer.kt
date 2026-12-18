package com.jinyi.mpsdebug

import android.util.Log
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

class DebugWsServer(
    private val requestedPort: Int,
    private val token: String,
    private val events: Events,
) {
    interface Events {
        fun helloPayload(): JSONObject
        fun onMessage(message: JSONObject)
        fun onClientDisconnected()
    }

    private companion object {
        const val TAG = "MpsDebugWs"
        const val GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        const val MAX_FRAME_SIZE = 128 * 1024 * 1024
    }

    private var serverSocket: ServerSocket? = null
    @Volatile
    private var running = false
    @Volatile
    private var actualPort = -1
    private val activeClient = AtomicReference<Connection?>()

    val port: Int
        get() = actualPort

    @Synchronized
    @Throws(IOException::class)
    fun start(): Int {
        if (running) return actualPort
        val socket = try {
            openBound(requestedPort)
        } catch (_: IOException) {
            if (requestedPort == 0) throw IOException("failed to bind WebSocket server")
            openBound(0)
        }
        serverSocket = socket
        actualPort = socket.localPort
        running = true
        thread(start = true, isDaemon = true, name = "mpsdebug-ws-accept") {
            acceptLoop(socket)
        }
        return actualPort
    }

    @Synchronized
    fun stop() {
        running = false
        try {
            serverSocket?.close()
        } catch (_: IOException) {
        }
        serverSocket = null
        activeClient.getAndSet(null)?.close(1001, "server stopping")
    }

    fun send(message: JSONObject) {
        activeClient.get()?.sendJson(message)
    }

    private fun openBound(port: Int): ServerSocket {
        val socket = ServerSocket()
        try {
            socket.reuseAddress = true
            socket.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), port))
            return socket
        } catch (error: IOException) {
            try {
                socket.close()
            } catch (_: IOException) {
            }
            throw error
        }
    }

    private fun acceptLoop(socket: ServerSocket) {
        while (running) {
            val client = try {
                socket.accept()
            } catch (_: IOException) {
                break
            }
            thread(start = true, isDaemon = true, name = "mpsdebug-ws-client") {
                handleClient(client)
            }
        }
    }

    private fun handleClient(socket: Socket) {
        var connection: Connection? = null
        try {
            val input = BufferedInputStream(socket.getInputStream())
            val output = BufferedOutputStream(socket.getOutputStream())
            if (!performHandshake(input, output)) {
                socket.close()
                return
            }

            val conn = Connection(socket, input, output)
            connection = conn
            socket.soTimeout = 10_000
            val helloText = conn.readTextMessage() ?: return
            val hello = try {
                JSONObject(helloText)
            } catch (_: Exception) {
                conn.sendJson(errorJson("invalid hello payload"))
                conn.close(1008, "invalid hello")
                return
            }
            if (hello.optString("type") != "hello" || hello.optString("token") != token) {
                conn.sendJson(errorJson("unauthorized"))
                conn.close(1008, "unauthorized")
                return
            }
            socket.soTimeout = 0

            val previous = activeClient.getAndSet(conn)
            if (previous != null && previous !== conn) {
                previous.close(1000, "replaced")
            }
            conn.sendJson(events.helloPayload())

            while (running && activeClient.get() === conn) {
                val text = try {
                    conn.readTextMessage()
                } catch (_: SocketTimeoutException) {
                    continue
                } catch (_: Exception) {
                    null
                } ?: break

                val message = try {
                    JSONObject(text)
                } catch (_: Exception) {
                    conn.sendJson(errorJson("invalid JSON message"))
                    continue
                }

                if (message.optString("type") == "ping") {
                    conn.sendJson(JSONObject().apply {
                        put("type", "pong")
                        if (message.has("requestId")) put("requestId", message.opt("requestId"))
                    })
                    continue
                }

                try {
                    events.onMessage(message)
                } catch (error: Throwable) {
                    conn.sendJson(errorJson(error.message ?: "internal error"))
                }
            }
        } catch (error: Throwable) {
            Log.w(TAG, "ws client failed", error)
        } finally {
            val conn = connection
            if (conn != null) {
                if (activeClient.compareAndSet(conn, null)) {
                    try {
                        events.onClientDisconnected()
                    } catch (_: Throwable) {
                    }
                }
                conn.close(1000, "")
            } else {
                try {
                    socket.close()
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun errorJson(message: String): JSONObject = JSONObject().apply {
        put("type", "error")
        put("ok", false)
        put("message", message)
    }

    private fun performHandshake(input: InputStream, output: OutputStream): Boolean {
        val header = ByteArrayOutputStream()
        var b1 = -1
        var b2 = -1
        var b3 = -1
        var b4 = -1
        while (true) {
            val value = input.read()
            if (value < 0) return false
            header.write(value)
            if (header.size() > 32 * 1024) return false
            b1 = b2
            b2 = b3
            b3 = b4
            b4 = value
            if (b1 == '\r'.code && b2 == '\n'.code && b3 == '\r'.code && b4 == '\n'.code) break
        }
        val request = String(header.toByteArray(), StandardCharsets.ISO_8859_1)
        val lines = request.split("\r\n")
        val keyLine = lines.firstOrNull { it.startsWith("Sec-WebSocket-Key:", ignoreCase = true) } ?: return false
        val key = keyLine.substringAfter(':').trim()
        val accept = Base64.getEncoder().encodeToString(
            MessageDigest.getInstance("SHA-1")
                .digest((key + GUID).toByteArray(StandardCharsets.US_ASCII)),
        )
        val response = buildString {
            append("HTTP/1.1 101 Switching Protocols\r\n")
            append("Upgrade: websocket\r\n")
            append("Connection: Upgrade\r\n")
            append("Sec-WebSocket-Accept: ")
            append(accept)
            append("\r\n\r\n")
        }
        output.write(response.toByteArray(StandardCharsets.US_ASCII))
        output.flush()
        return true
    }

    private inner class Connection(
        private val socket: Socket,
        private val input: InputStream,
        private val output: OutputStream,
    ) {
        private val writeLock = Any()
        @Volatile
        private var closed = false

        fun sendJson(message: JSONObject) {
            sendFrame(0x1, message.toString().toByteArray(StandardCharsets.UTF_8))
        }

        fun readTextMessage(): String? {
            val fragments = ByteArrayOutputStream()
            var fragmentedText = false
            while (true) {
                if (closed) return null
                val first = input.read()
                if (first < 0) return null
                val second = input.read()
                if (second < 0) return null

                val fin = (first and 0x80) != 0
                val opcode = first and 0x0F
                val masked = (second and 0x80) != 0
                var length = (second and 0x7F).toLong()
                if (length == 126L) {
                    val bytes = readFully(2)
                    length = ((bytes[0].toLong() and 0xFF) shl 8) or (bytes[1].toLong() and 0xFF)
                } else if (length == 127L) {
                    val bytes = readFully(8)
                    if ((bytes[0].toInt() and 0x80) != 0) throw IOException("invalid frame length")
                    length = 0
                    for (byte in bytes) {
                        length = (length shl 8) or (byte.toLong() and 0xFF)
                    }
                }
                if (!masked) throw IOException("client frame is not masked")
                if (length > MAX_FRAME_SIZE) throw IOException("frame too large")

                val mask = readFully(4)
                val payload = if (length > 0) readFully(length.toInt()) else ByteArray(0)
                for (index in payload.indices) {
                    payload[index] = (payload[index].toInt() xor mask[index and 3].toInt()).toByte()
                }

                when (opcode) {
                    0x9 -> sendFrame(0xA, payload)
                    0xA -> Unit
                    0x8 -> {
                        close(1000, "")
                        return null
                    }
                    0x1 -> {
                        if (fragmentedText) throw IOException("unexpected text frame during fragmentation")
                        if (fin) return String(payload, StandardCharsets.UTF_8)
                        fragments.write(payload)
                        fragmentedText = true
                    }
                    0x0 -> {
                        if (!fragmentedText) throw IOException("unexpected continuation frame")
                        fragments.write(payload)
                        if (fin) return String(fragments.toByteArray(), StandardCharsets.UTF_8)
                    }
                    else -> throw IOException("unsupported frame opcode: $opcode")
                }
            }
        }

        private fun readFully(length: Int): ByteArray {
            val buffer = ByteArray(length)
            var offset = 0
            while (offset < length) {
                val read = input.read(buffer, offset, length - offset)
                if (read < 0) throw EOFException("unexpected end of stream")
                offset += read
            }
            return buffer
        }

        private fun sendFrame(opcode: Int, payload: ByteArray) {
            synchronized(writeLock) {
                if (closed) return
                try {
                    writeFrameLocked(opcode, payload)
                } catch (_: IOException) {
                    closed = true
                    try {
                        socket.close()
                    } catch (_: IOException) {
                    }
                }
            }
        }

        private fun writeFrameLocked(opcode: Int, payload: ByteArray) {
            val header = ByteArrayOutputStream(10)
            header.write(0x80 or opcode)
            when {
                payload.size < 126 -> header.write(payload.size)
                payload.size <= 0xFFFF -> {
                    header.write(126)
                    header.write((payload.size ushr 8) and 0xFF)
                    header.write(payload.size and 0xFF)
                }
                else -> {
                    header.write(127)
                    val size = payload.size.toLong()
                    for (shift in 7 downTo 0) {
                        header.write(((size ushr (8 * shift)) and 0xFF).toInt())
                    }
                }
            }
            output.write(header.toByteArray())
            output.write(payload)
            output.flush()
        }

        fun close(code: Int, reason: String) {
            synchronized(writeLock) {
                if (closed) {
                    try {
                        socket.close()
                    } catch (_: IOException) {
                    }
                    return
                }
                closed = true
                try {
                    val reasonBytes = reason.toByteArray(StandardCharsets.UTF_8)
                    val payload = ByteArray(2 + reasonBytes.size)
                    payload[0] = ((code ushr 8) and 0xFF).toByte()
                    payload[1] = (code and 0xFF).toByte()
                    System.arraycopy(reasonBytes, 0, payload, 2, reasonBytes.size)
                    writeFrameLocked(0x8, payload)
                } catch (_: Exception) {
                }
                try {
                    socket.close()
                } catch (_: IOException) {
                }
            }
        }
    }
}
