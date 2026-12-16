package com.jinyi.mpsdebug

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

object RenderInspector {
    private val hookGeneration = AtomicLong(0)
    private const val MAX_HOOK_ATTEMPTS = 120

    private val CONSOLE_ENSURE_SCRIPT = """
        (function(){
          try {
            if (location.href.indexOf('pageFrame.html') === -1) {
              return JSON.stringify({ ok: false, pageFrame: false, href: location.href });
            }
            if (window.__mpsdebugConsoleHooked) {
              return JSON.stringify({ ok: true, pageFrame: true, hooked: true });
            }
            function serialize(value) {
              if (typeof value === 'string') return value;
              if (value === null) return 'null';
              if (typeof value === 'undefined') return 'undefined';
              if (typeof value === 'function') return '[Function]';
              if (typeof value === 'object') {
                try {
                  var seen = [];
                  return JSON.stringify(value, function(key, item) {
                    if (typeof item === 'object' && item !== null) {
                      if (seen.indexOf(item) !== -1) return '[Circular]';
                      seen.push(item);
                    }
                    if (typeof item === 'function') return '[Function]';
                    if (typeof item === 'undefined') return '[undefined]';
                    return item;
                  });
                } catch (error) {
                  try { return String(value); } catch (ignored) { return '[object]'; }
                }
              }
              return String(value);
            }
            var methods = ['log', 'info', 'warn', 'error', 'debug'];
            for (var i = 0; i < methods.length; i++) {
              (function(name) {
                if (typeof console[name] !== 'function') return;
                var original = console[name].bind(console);
                console[name] = function() {
                  var args = [];
                  for (var j = 0; j < arguments.length; j++) {
                    args.push(serialize(arguments[j]));
                  }
                  original.apply(console, args);
                };
              })(methods[i]);
            }
            window.__mpsdebugConsoleHooked = true;
            return JSON.stringify({ ok: true, pageFrame: true, hooked: true });
          } catch (error) {
            return JSON.stringify({
              ok: false,
              pageFrame: location.href.indexOf('pageFrame.html') !== -1,
              error: String(error && error.message || error)
            });
          }
        })()
    """.trimIndent()

    fun installConsoleHook(activity: Activity) {
        if (!activity.javaClass.name.contains("DiminaActivity")) return
        val generation = hookGeneration.incrementAndGet()
        Handler(Looper.getMainLooper()).post {
            attemptConsoleHook(activity, generation, 0)
        }
    }

    private fun attemptConsoleHook(activity: Activity, generation: Long, attempt: Int) {
        if (activity.isDestroyed || hookGeneration.get() != generation) return
        val webView = findPageWebView(activity)
        if (webView == null) {
            scheduleNextConsoleHook(activity, generation, attempt)
            return
        }
        webView.evaluateJavascript(CONSOLE_ENSURE_SCRIPT) { raw ->
            val decoded = decodeResult(raw)
            val installed = decoded.contains("\"ok\":true") && decoded.contains("\"pageFrame\":true")
            if (!installed) scheduleNextConsoleHook(activity, generation, attempt)
        }
    }

    private fun scheduleNextConsoleHook(activity: Activity, generation: Long, attempt: Int) {
        if (attempt >= MAX_HOOK_ATTEMPTS || activity.isDestroyed || hookGeneration.get() != generation) {
            return
        }
        val delayMs = when {
            attempt < 40 -> 10L
            attempt < 80 -> 50L
            else -> 250L
        }
        Handler(Looper.getMainLooper()).postDelayed(
            { attemptConsoleHook(activity, generation, attempt + 1) },
            delayMs,
        )
    }

    fun evaluate(activity: Activity, script: String): String {
        val latch = CountDownLatch(1)
        val result = AtomicReference<String>(null)
        Handler(Looper.getMainLooper()).post {
            try {
                val webView = findPageWebView(activity)
                if (webView == null) {
                    result.set(errorJson("render WebView not found"))
                    return@post
                }
                webView.evaluateJavascript(script) { raw ->
                    result.set(decodeResult(raw))
                    latch.countDown()
                }
            } catch (error: Throwable) {
                result.set(errorJson(error.message ?: "render eval failed"))
                latch.countDown()
            }
        }
        if (!latch.await(10, TimeUnit.SECONDS)) {
            return errorJson("render eval timeout")
        }
        return result.get() ?: errorJson("render eval empty")
    }

    private fun findPageWebView(activity: Activity): WebView? {
        val webViews = mutableListOf<WebView>()
        fun walk(view: View?) {
            if (view == null) return
            if (view is WebView) webViews.add(view)
            if (view is ViewGroup) {
                for (index in 0 until view.childCount) walk(view.getChildAt(index))
            }
        }
        walk(activity.window?.decorView)
        val attached = webViews.filter { it.isAttachedToWindow }
        val pool = if (attached.isNotEmpty()) attached else webViews
        return pool.firstOrNull { it.url?.contains("pageFrame") == true } ?: pool.firstOrNull()
    }

    private fun decodeResult(raw: String?): String {
        if (raw == null || raw == "null") return "null"
        return try {
            val value = JSONTokener(raw).nextValue()
            if (value is String) value else raw
        } catch (_: Throwable) {
            raw
        }
    }

    private fun errorJson(message: String): String =
        JSONObject().apply {
            put("ok", false)
            put("error", message)
        }.toString()
}
