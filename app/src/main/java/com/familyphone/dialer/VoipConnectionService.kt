package com.familyphone.dialer

import android.content.Context
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager

/**
 * Self-managed ConnectionService for Wi-Fi / WebRTC calls.
 * Telecom tracks these calls (so the OS knows a call is in progress, other apps' calls
 * are arbitrated, and our process gets call-grade priority) but does NOT draw any UI for
 * them: Android never shows self-managed calls in the stock in-call screen.
 */
class VoipConnectionService : ConnectionService() {

    override fun onCreateIncomingConnection(
        account: PhoneAccountHandle?, request: ConnectionRequest?
    ): Connection {
        val number = request?.address?.schemeSpecificPart ?: ""
        val info = CallRegistry.takePending(number)
            ?: return Connection.createFailedConnection(DisconnectCause(DisconnectCause.ERROR))
        val c = VoipConnection(applicationContext, info)
        c.setAddress(request?.address, TelecomManager.PRESENTATION_ALLOWED)
        c.setCallerDisplayName(info.title, TelecomManager.PRESENTATION_ALLOWED)
        c.setRinging()
        CallController.connections[info.id] = c
        return c
    }

    override fun onCreateOutgoingConnection(
        account: PhoneAccountHandle?, request: ConnectionRequest?
    ): Connection {
        val number = request?.address?.schemeSpecificPart ?: ""
        val info = CallRegistry.takePending(number)
            ?: return Connection.createFailedConnection(DisconnectCause(DisconnectCause.ERROR))
        val c = VoipConnection(applicationContext, info)
        c.setAddress(request?.address, TelecomManager.PRESENTATION_ALLOWED)
        c.setDialing()
        CallController.connections[info.id] = c
        return c
    }

    override fun onCreateIncomingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest?) {
        request?.address?.schemeSpecificPart?.let { CallRegistry.takePending(it) }
    }

    override fun onCreateOutgoingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest?) {
        request?.address?.schemeSpecificPart?.let { CallRegistry.takePending(it) }
    }
}

class VoipConnection(private val ctx: Context, private val info: CallRegistry.Info) : Connection() {

    init {
        setConnectionProperties(PROPERTY_SELF_MANAGED)
        setAudioModeIsVoip(true)
    }

    override fun onAnswer() { CallController.answer(info.id) }
    override fun onAnswer(videoState: Int) { CallController.answer(info.id) }
    override fun onReject() { CallController.reject(info.id) }
    override fun onDisconnect() { CallController.hangup(info.id) }
    override fun onAbort() { CallController.hangup(info.id) }

    override fun onShowIncomingCallUi() {
        if (info.state == CallRegistry.State.RINGING) CallController.showIncoming(ctx, info)
    }
}
