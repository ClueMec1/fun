package com.familyphone.dialer

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager

/**
 * Audio focus + communication mode for live calls, so music pauses, volume keys
 * control call volume and the earpiece / speaker routing works like a normal phone call.
 */
object AudioHelper {
    private var focus: AudioFocusRequest? = null
    private var inCall = false

    @Synchronized
    fun enterCall(ctx: Context) {
        if (inCall) return
        val am = ctx.applicationContext.getSystemService(AudioManager::class.java) ?: return
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attrs)
            .setOnAudioFocusChangeListener { /* Telecom puts the call on hold for real interruptions */ }
            .build()
        focus = req
        am.requestAudioFocus(req)
        if (am.mode != AudioManager.MODE_IN_COMMUNICATION) am.mode = AudioManager.MODE_IN_COMMUNICATION
        inCall = true
    }

    @Suppress("DEPRECATION")
    @Synchronized
    fun leaveCall(ctx: Context) {
        if (!inCall) return
        val am = ctx.applicationContext.getSystemService(AudioManager::class.java) ?: return
        am.isSpeakerphoneOn = false
        focus?.let { am.abandonAudioFocusRequest(it) }
        focus = null
        am.mode = AudioManager.MODE_NORMAL
        inCall = false
    }

    @Suppress("DEPRECATION")
    fun setSpeaker(ctx: Context, on: Boolean) {
        val am = ctx.applicationContext.getSystemService(AudioManager::class.java) ?: return
        am.isSpeakerphoneOn = on
    }
}
