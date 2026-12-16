package com.jinyi.mpsdebug

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import com.didi.dimina.api.ext.ExtCallback
import org.json.JSONObject

object MockHostModule {
    fun handle(event: String, data: JSONObject, callback: ExtCallback): Runnable? {
        return when (event) {
            "getToken" -> {
                val token = if (MockSessionStore.loggedIn) MockSessionStore.currentUser.token else ""
                callback.onSuccess(JSONObject().apply { put("accessToken", token) })
                null
            }

            "getCurrentUser" -> {
                callback.onSuccess(currentUserPayload())
                null
            }

            "getBaseUrl" -> {
                callback.onSuccess(
                    JSONObject().apply {
                        put("baseUrl", MockSessionStore.baseUrl)
                        put("apiEnv", MockSessionStore.apiEnv)
                    },
                )
                null
            }

            "getSystemInfo" -> {
                callback.onSuccess(
                    JSONObject().apply {
                        put("platform", "android")
                        put("brand", Build.BRAND)
                        put("model", Build.MODEL)
                        put("system", Build.VERSION.RELEASE)
                        put("sdkVersion", Build.VERSION.SDK_INT)
                        put("hostApp", "mpsdebug")
                    },
                )
                null
            }

            "showToast" -> {
                val message = data.optString("message", "")
                Handler(Looper.getMainLooper()).post {
                    Toast.makeText(DebugRuntime.appContext, message, Toast.LENGTH_SHORT).show()
                }
                callback.onSuccess(JSONObject().apply { put("status", "success") })
                null
            }

            else -> {
                callback.onFail(JSONObject().apply { put("errMsg", "unknown event: $event") })
                null
            }
        }
    }

    private fun currentUserPayload(): JSONObject {
        if (!MockSessionStore.loggedIn) {
            return JSONObject().apply {
                put("userName", "")
                put("name", "")
                put("workCode", "")
                put("number", "")
                put("id", 0)
                put("position", "")
                put("department", JSONObject().apply {
                    put("id", 0)
                    put("number", "")
                    put("name", "")
                })
            }
        }

        val user = MockSessionStore.currentUser
        return JSONObject().apply {
            put("userName", user.userName.ifBlank { user.name })
            put("nickName", user.name)
            put("name", user.name)
            put("workCode", user.workCode)
            put("number", user.workCode)
            put("id", user.id)
            put("position", user.position)
            if (user.avatar.isNotBlank()) put("avatar", user.avatar)
            put("department", JSONObject().apply {
                put("id", user.departmentId)
                put("number", user.departmentNumber)
                put("name", user.departmentName)
            })
        }
    }
}
