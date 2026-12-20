package com.familyphone.dialer

import android.telecom.Call
import android.telecom.CallAudioState
import android.telecom.InCallService
import android.telecom.VideoProfile
import java.util.UUID

/**
 * Required for the "Default phone app" role. Telecom binds this service for every
 * non-self-managed call: carrier/SIM calls on devices that have a SIM, plus anything
 * else routed to the default dialer. It maps each android.telecom.Call into the same
 * CallRegistry / CallActivity pipeline used for Wi-Fi calls.
 *
 * It never sees our own Wi-Fi/WebRTC calls: those are self-managed, which Android
 * deliberately hides from InCallService.
 */
class PhoneInCallService : InCallService() {

    private val byCall = HashMap<Call, CallRegistry.Info>()

    @Suppress("DEPRECATION")
    override fun onCallAdded(call: Call) {
        val number = call.details?.handle?.schemeSpecificPart ?: ""
        val name = call.details?.callerDisplayName ?: ""
        val incoming = call.state == Call.STATE_RINGING
        val info = CallRegistry.Info(UUID.randomUUID().toString(), number, name, incoming, voip = false)
        info.answer = { call.answer(VideoProfile.STATE_AUDIO_ONLY) }
        info.reject = { call.reject(false, null) }
        info.hangup = { call.disconnect() }
        info.setMute = { m -> info.muted = m; setMuted(m) }
        info.setSpeaker = { s ->
            info.speaker = s
            setAudioRoute(if (s) CallAudioState.ROUTE_SPEAKER else CallAudioState.ROUTE_EARPIECE)
        }
        sync(call, info)
        byCall[call] = info
        CallRegistry.add(info)

        call.registerCallback(object : Call.Callback() {
            override fun onStateChanged(c: Call, state: Int) {
                byCall[c]?.let { sync(c, it); CallRegistry.changed() }
                if (state == Call.STATE_ACTIVE) onActive()
            }
        })

        if (incoming) CallController.showIncoming(applicationContext, info)
        else CallController.openCallScreen(applicationContext)
        ListenerService.refresh(applicationContext)
    }

    override fun onCallRemoved(call: Call) {
        val info = byCall.remove(call) ?: return
        CallRegistry.remove(info.id)
        Ringer.stop()
        Notifs.cancelCall(applicationContext)
        ListenerService.refresh(applicationContext)
    }

    private fun onActive() {
        Ringer.stop()
        Notifs.cancelCall(applicationContext)
        ListenerService.refresh(applicationContext)
    }

    private fun sync(call: Call, info: CallRegistry.Info) {
        val was = info.state
        info.state = when (call.state) {
            Call.STATE_RINGING -> CallRegistry.State.RINGING
            Call.STATE_DIALING, Call.STATE_CONNECTING, Call.STATE_PULLING_CALL -> CallRegistry.State.DIALING
            Call.STATE_ACTIVE -> CallRegistry.State.ACTIVE
            Call.STATE_HOLDING -> CallRegistry.State.HOLDING
            else -> CallRegistry.State.ENDED
        }
        if (info.state == CallRegistry.State.ACTIVE && was != CallRegistry.State.ACTIVE) {
            info.connectedAt = System.currentTimeMillis()
        }
    }
}
