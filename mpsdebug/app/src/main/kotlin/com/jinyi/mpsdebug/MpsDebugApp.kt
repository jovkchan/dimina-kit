package com.jinyi.mpsdebug

import android.app.Activity
import android.app.Application
import android.os.Bundle
import com.didi.dimina.Dimina

class MpsDebugApp : Application() {
    override fun onCreate() {
        super.onCreate()
        DebugRuntime.init(this)
        Dimina.init(
            this,
            Dimina.DiminaConfig.Builder()
                .setDebugMode(true)
                .build(),
        )
        Dimina.getInstance().registerExtModule("HostModule") { event, data, callback ->
            MockHostModule.handle(event, data, callback)
        }
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityResumed(activity: Activity) {
                DebugRuntime.updateForegroundActivity(activity)
                RenderInspector.installConsoleHook(activity)
            }

            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityStarted(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivityStopped(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
    }
}

