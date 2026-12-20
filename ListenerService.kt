package com.familyphone.dialer

import android.annotation.SuppressLint
import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Foreground service that keeps the process (and therefore the WebView that holds the
 * Firebase signaling connection) alive while the screen is off.
 *
 *  - Idle:    low-priority "listening" notification.
 *  - In call: promoted to phoneCall|microphone so the microphone keeps working in the
 *             background and the process gets call-grade priority.
 *  - Optional "max reliability" mode adds a partial CPU wake lock and a Wi-Fi lock.
 *
 * Trade-offs are documented in the README: this costs battery, and some OEM skins still
 * kill foreground services unless the app is exempted from battery optimisation.
 */
class ListenerService : Service() {

    companion object {
        private const val TAG = "ListenerService"
        const val ACTION_START = "start"
        const val ACTION_STOP = "stop"
        const val ACTION_REFRESH = "refresh"
        @Volatile var running = false

        fun start(ctx: Context) {
            try {
                ContextCompat.startForegroundService(
                    ctx, Intent(ctx, ListenerService::class.java).setAction(ACTION_START))
            } catch (e: Exception) {
                Log.w(TAG, "start blocked: $e")
            }
        }

        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, ListenerService::class.java))
        }

        /** Re-evaluate notification + foreground type after the call state changed. */
        fun refresh(ctx: Context) {
            if (!running) return
            try {
                ContextCompat.startForegroundService(
                    ctx, Intent(ctx, ListenerService::class.java).setAction(ACTION_REFRESH))
            } catch (e: Exception) {
                Log.w(TAG, "refresh blocked: $e")
            }
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        running = true
        promote()
        applyLocks(Prefs.reliable(this))
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        applyLocks(false)
        super.onDestroy()
    }

    private fun promote() {
        val current = CallRegistry.all().firstOrNull {
            it.state == CallRegistry.State.ACTIVE || it.state == CallRegistry.State.DIALING
        }
        val note: Notification = if (current != null) Notifs.ongoing(this, current) else Notifs.listener(this)
        val inCall = current != null

        if (Build.VERSION.SDK_INT < 29) {
            startForeground(Notifs.ID_LISTENER, note)
            return
        }

        // Most capable type first, then progressively safer fallbacks.
        val candidates = ArrayList<Int>()
        if (inCall) {
            if (Build.VERSION.SDK_INT >= 30) {
                candidates += ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            }
            candidates += ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
        }
        if (Build.VERSION.SDK_INT >= 34) candidates += ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        else candidates += ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL

        for (type in candidates) {
            try {
                startForeground(Notifs.ID_LISTENER, note, type)
                return
            } catch (e: Exception) {
                Log.w(TAG, "startForeground(type=$type) failed: $e")
            }
        }
        // Last resort so the service never crashes the process.
        try { startForeground(Notifs.ID_LISTENER, note) } catch (e: Exception) { stopSelf() }
    }

    @SuppressLint("WakelockTimeout", "WifiManagerLeak")
    @Suppress("DEPRECATION")
    private fun applyLocks(enable: Boolean) {
        try {
            if (enable) {
                if (wakeLock == null) {
                    wakeLock = getSystemService(PowerManager::class.java)
                        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "familyphone:listener")
                        .apply { setReferenceCounted(false); acquire() }
                }
                if (wifiLock == null) {
                    wifiLock = applicationContext.getSystemService(WifiManager::class.java)
                        ?.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "familyphone:wifi")
                        ?.apply { setReferenceCounted(false); acquire() }
                }
            } else {
                wakeLock?.let { if (it.isHeld) it.release() }
                wakeLock = null
                wifiLock?.let { if (it.isHeld) it.release() }
                wifiLock = null
            }
        } catch (e: Exception) {
            Log.w(TAG, "locks: $e")
        }
    }
}
