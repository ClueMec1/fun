package com.familyphone.dialer

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.telecom.DisconnectCause
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.util.Log

/**
 * Glue between the three places a call can live:
 *  - the WebView (owns the actual WebRTC PeerConnection),
 *  - Android Telecom (self-managed ConnectionService, gives the OS a call to track),
 *  - the native call screen / notifications.
 *
 * Telecom is best-effort: if it refuses a call (for example another app already has a
 * call) the call still works through the native UI and the WebView.
 */
object CallController {
    private const val TAG = "CallController"
    private const val ACCOUNT_ID = "familyphone_voip"

    lateinit var app: Context
        private set
    val connections = HashMap<String, VoipConnection>()

    fun init(ctx: Context) {
        app = ctx.applicationContext
        registerAccount()
    }

    fun handle(): PhoneAccountHandle =
        PhoneAccountHandle(android.content.ComponentName(app, VoipConnectionService::class.java), ACCOUNT_ID)

    private fun registerAccount() {
        try {
            val tm = app.getSystemService(TelecomManager::class.java)
            val account = PhoneAccount.builder(handle(), "Family Phone (Wi-Fi)")
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                .addSupportedUriScheme(PhoneAccount.SCHEME_SIP)
                .build()
            tm.registerPhoneAccount(account)
        } catch (e: Exception) {
            Log.w(TAG, "registerPhoneAccount failed", e)
        }
    }

    // ---- Calls started from the WebView ------------------------------------------------

    private fun wire(info: CallRegistry.Info) {
        info.answer = { WebHost.emit("answer", info.id) }
        info.reject = { WebHost.emit("reject", info.id) }
        info.hangup = { WebHost.emit("hangup", info.id) }
        info.setMute = { m -> info.muted = m; WebHost.emit("mute", info.id, m) }
        info.setSpeaker = { s -> info.speaker = s; AudioHelper.setSpeaker(app, s) }
    }

    fun incoming(id: String, number: String, name: String) {
        if (CallRegistry.get(id) != null) return
        val info = CallRegistry.Info(id, number, name, incoming = true, voip = true)
        wire(info)
        CallRegistry.add(info)
        CallRegistry.putPending(number, info)
        try {
            val extras = Bundle().apply {
                putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, Uri.fromParts(PhoneAccount.SCHEME_SIP, number, null))
            }
            app.getSystemService(TelecomManager::class.java).addNewIncomingCall(handle(), extras)
        } catch (e: Exception) {
            // Telecom said no. The call still rings through our own UI.
            Log.w(TAG, "addNewIncomingCall failed: $e")
            CallRegistry.takePending(number)
        }
        showIncoming(app, info)
    }

    fun outgoing(id: String, number: String, name: String) {
        if (CallRegistry.get(id) != null) return
        val info = CallRegistry.Info(id, number, name, incoming = false, voip = true)
        wire(info)
        CallRegistry.add(info)
        CallRegistry.putPending(number, info)
        AudioHelper.enterCall(app)
        try {
            val extras = Bundle().apply {
                putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle())
            }
            app.getSystemService(TelecomManager::class.java)
                .placeCall(Uri.fromParts(PhoneAccount.SCHEME_SIP, number, null), extras)
        } catch (e: Exception) {
            Log.w(TAG, "placeCall failed: $e")
            CallRegistry.takePending(number)
        }
        ListenerService.refresh(app)
        openCallScreen(app)
    }

    /** The WebView reports the media path is up (answered / remote answered). */
    fun onActive(id: String) {
        val info = CallRegistry.get(id) ?: return
        if (info.state == CallRegistry.State.ACTIVE) return
        info.state = CallRegistry.State.ACTIVE
        info.connectedAt = System.currentTimeMillis()
        Ringer.stop()
        Notifs.cancelCall(app)
        AudioHelper.enterCall(app)
        connections[id]?.setActive()
        ListenerService.refresh(app)
        CallRegistry.changed()
    }

    /** The WebView reports the call is over (hang-up, remote bye, decline, handed to answering machine). */
    fun onEnded(id: String, reason: String) {
        val info = CallRegistry.remove(id) ?: return
        info.state = CallRegistry.State.ENDED
        info.ringTimeout = null
        val cause = when (reason) {
            "rejected" -> DisconnectCause.REJECTED
            "missed", "machine" -> DisconnectCause.MISSED
            "remote" -> DisconnectCause.REMOTE
            "busy" -> DisconnectCause.BUSY
            "error" -> DisconnectCause.ERROR
            else -> DisconnectCause.LOCAL
        }
        connections.remove(id)?.let {
            it.setDisconnected(DisconnectCause(cause))
            it.destroy()
        }
        CallRegistry.takePending(info.number)
        if (CallRegistry.all().none { it.state == CallRegistry.State.RINGING }) {
            Ringer.stop()
            Notifs.cancelCall(app)
        }
        if (!CallRegistry.hasActive()) AudioHelper.leaveCall(app)
        ListenerService.refresh(app)
    }

    // ---- Commands from the native UI / notifications / Telecom --------------------------

    fun answer(id: String) {
        val info = CallRegistry.get(id) ?: return
        Ringer.stop()
        info.answer?.invoke()
    }

    fun reject(id: String) {
        val info = CallRegistry.get(id) ?: return
        Ringer.stop()
        info.reject?.invoke()
    }

    fun hangup(id: String) {
        val info = CallRegistry.get(id) ?: return
        if (info.incoming && info.state == CallRegistry.State.RINGING) reject(id) else info.hangup?.invoke()
    }

    fun showIncoming(ctx: Context, info: CallRegistry.Info) {
        Ringer.start(ctx)
        Notifs.showIncoming(ctx, info)
        openCallScreen(ctx)
    }

    /** Works while the app is visible; from the background the full-screen-intent notification takes over. */
    fun openCallScreen(ctx: Context) {
        try {
            ctx.startActivity(
                Intent(ctx, CallActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        } catch (e: Exception) {
            Log.d(TAG, "openCallScreen blocked: $e")
        }
    }
}
