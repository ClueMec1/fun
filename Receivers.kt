package com.familyphone.dialer

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (Prefs.listen(context)) {
            Notifs.init(context)
            ListenerService.start(context)
        }
    }
}

/** Decline / hang-up buttons on call notifications (Answer opens CallActivity instead). */
class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val id = intent?.getStringExtra(Notifs.EXTRA_ID) ?: return
        when (intent.action) {
            Notifs.ACTION_DECLINE -> CallController.reject(id)
            Notifs.ACTION_HANGUP -> CallController.hangup(id)
        }
    }
}
