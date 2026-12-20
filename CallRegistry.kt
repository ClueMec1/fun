package com.familyphone.dialer

import android.os.Handler
import android.os.Looper
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Single source of truth for every call the native UI knows about:
 *  - Wi-Fi/WebRTC calls (owned by [VoipConnection], or a Telecom-less fallback)
 *  - carrier/SIM calls reported by [PhoneInCallService]
 *
 * The call screen, notifications and the WebView bridge all talk to this object
 * so they behave the same regardless of where the call came from.
 */
object CallRegistry {

    enum class State { RINGING, DIALING, ACTIVE, HOLDING, ENDED }

    class Info(
        val id: String,
        val number: String,
        var name: String,
        val incoming: Boolean,
        val voip: Boolean
    ) {
        @Volatile var state: State = if (incoming) State.RINGING else State.DIALING
        @Volatile var connectedAt: Long = 0L
        @Volatile var muted: Boolean = false
        @Volatile var speaker: Boolean = false

        // Actions supplied by whoever owns the call (VoipConnection / InCallService).
        var answer: (() -> Unit)? = null
        var reject: (() -> Unit)? = null
        var hangup: (() -> Unit)? = null
        var setMute: ((Boolean) -> Unit)? = null
        var setSpeaker: ((Boolean) -> Unit)? = null

        // Native ring timeout (not throttled when the WebView is in the background).
        var ringTimeout: Runnable? = null

        val title: String get() = if (name.isNotBlank()) name else Util.formatNumber(number)
    }

    fun interface Listener { fun onCallsChanged() }

    private val main = Handler(Looper.getMainLooper())
    private val calls = LinkedHashMap<String, Info>()
    private val pending = HashMap<String, Info>()
    private val listeners = CopyOnWriteArraySet<Listener>()

    @Synchronized fun add(info: Info) { calls[info.id] = info; changed() }
    @Synchronized fun get(id: String?): Info? = if (id == null) null else calls[id]
    @Synchronized fun remove(id: String): Info? { val i = calls.remove(id); changed(); return i }
    @Synchronized fun all(): List<Info> = calls.values.toList()

    /** The call the call screen should show: ringing first, then active/dialing, then anything. */
    @Synchronized fun current(): Info? =
        calls.values.firstOrNull { it.state == State.RINGING }
            ?: calls.values.firstOrNull { it.state == State.ACTIVE || it.state == State.DIALING }
            ?: calls.values.firstOrNull()

    @Synchronized fun hasActive(): Boolean =
        calls.values.any { it.state == State.ACTIVE || it.state == State.DIALING || it.state == State.HOLDING }

    /** Hand-off between NativeBridge and ConnectionService, keyed by dialled/caller number. */
    @Synchronized fun putPending(number: String, info: Info) { pending[number] = info }
    @Synchronized fun takePending(number: String): Info? = pending.remove(number)

    fun changed() { main.post { listeners.forEach { it.onCallsChanged() } } }
    fun addListener(l: Listener) { listeners.add(l) }
    fun removeListener(l: Listener) { listeners.remove(l) }
}
