package com.familyphone.dialer

import android.app.Application

class PhoneApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Notifs.init(this)
        CallController.init(this)
        // Create the WebView early so Firebase signaling is up even when the process was
        // started by the boot receiver / listener service with no Activity.
        if (Prefs.listen(this)) WebHost.get(this)
    }
}
