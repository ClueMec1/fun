package com.familyphone.dialer

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator

/**
 * Self-managed calls are not rung by the system, so the app plays the user's
 * ringtone and vibrates itself, honouring the ringer mode (silent / vibrate / normal).
 */
object Ringer {
    private var ringtone: Ringtone? = null
    private var vibrator: Vibrator? = null

    @SuppressLint("NewApi")
    @Synchronized
    fun start(ctx: Context) {
        stop()
        val app = ctx.applicationContext
        val am = app.getSystemService(AudioManager::class.java) ?: return
        val mode = am.ringerMode
        if (mode == AudioManager.RINGER_MODE_SILENT) return

        if (mode == AudioManager.RINGER_MODE_NORMAL) {
            try {
                val uri = RingtoneManager.getActualDefaultRingtoneUri(app, RingtoneManager.TYPE_RINGTONE)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                ringtone = RingtoneManager.getRingtone(app, uri)?.apply {
                    audioAttributes = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                    if (Build.VERSION.SDK_INT >= 28) isLooping = true
                    play()
                }
            } catch (_: Exception) { }
        }

        try {
            vibrator = app.getSystemService(Vibrator::class.java)?.also {
                if (it.hasVibrator()) {
                    it.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 800, 900), 0))
                }
            }
        } catch (_: Exception) { }
    }

    @Synchronized
    fun stop() {
        try { ringtone?.stop() } catch (_: Exception) { }
        ringtone = null
        try { vibrator?.cancel() } catch (_: Exception) { }
        vibrator = null
    }
}
