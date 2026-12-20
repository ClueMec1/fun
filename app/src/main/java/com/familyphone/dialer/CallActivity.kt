package com.familyphone.dialer

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/**
 * Native incoming / outgoing / active call screen. One screen for every call type
 * (Wi-Fi WebRTC and carrier), driven entirely by [CallRegistry].
 */
class CallActivity : AppCompatActivity(), CallRegistry.Listener {

    private val ui = Handler(Looper.getMainLooper())
    private lateinit var nameView: TextView
    private lateinit var numberView: TextView
    private lateinit var statusView: TextView
    private lateinit var row: LinearLayout
    private var shownKey = ""

    private val ticker = object : Runnable {
        override fun run() { render(); ui.postDelayed(this, 1000) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true); setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        buildUi()
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(i: Intent?) {
        if (i?.action == Notifs.ACTION_ANSWER) {
            i.getStringExtra(Notifs.EXTRA_ID)?.let { CallController.answer(it) }
            i.action = null
            // Let the user see the call without unlocking first; the mic works on a locked screen.
            if (Build.VERSION.SDK_INT >= 26) {
                getSystemService(KeyguardManager::class.java)?.requestDismissKeyguard(this, null)
            }
        }
    }

    override fun onStart() {
        super.onStart()
        CallRegistry.addListener(this)
        ui.post(ticker)
    }

    override fun onStop() {
        ui.removeCallbacks(ticker)
        CallRegistry.removeListener(this)
        super.onStop()
    }

    override fun onCallsChanged() = render()

    // ---- UI -----------------------------------------------------------------------------

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = FrameLayout(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                intArrayOf(Color.parseColor("#1B0B1E"), Color.parseColor("#0B0B12")))
        }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(96), dp(24), dp(56))
        }
        val avatar = TextView(this).apply {
            text = "☎"; textSize = 44f; gravity = Gravity.CENTER; setTextColor(Color.WHITE)
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR,
                intArrayOf(Color.parseColor("#FF8A00"), Color.parseColor("#FF2D87"))).apply { shape = GradientDrawable.OVAL }
        }
        col.addView(avatar, LinearLayout.LayoutParams(dp(120), dp(120)))

        nameView = TextView(this).apply {
            textSize = 30f; setTextColor(Color.WHITE); typeface = Typeface.DEFAULT_BOLD; gravity = Gravity.CENTER
        }
        numberView = TextView(this).apply { textSize = 16f; setTextColor(Color.parseColor("#A1A1B5")); gravity = Gravity.CENTER }
        statusView = TextView(this).apply { textSize = 18f; setTextColor(Color.parseColor("#FF8A00")); gravity = Gravity.CENTER }
        col.addView(nameView, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(28) })
        col.addView(numberView, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(4) })
        col.addView(statusView, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })

        col.addView(View(this), LinearLayout.LayoutParams(0, 0, 1f))
        row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        col.addView(row, LinearLayout.LayoutParams(-1, -2))

        root.addView(col, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
    }

    private fun circleButton(label: String, caption: String, color: Int, big: Boolean = false, onClick: () -> Unit): View {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
        val size = if (big) 80 else 68
        val b = TextView(this).apply {
            text = label; textSize = if (big) 30f else 24f; gravity = Gravity.CENTER; setTextColor(Color.WHITE)
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }
            setOnClickListener { onClick() }
            contentDescription = caption
        }
        box.addView(b, LinearLayout.LayoutParams(dp(size), dp(size)))
        box.addView(TextView(this).apply {
            text = caption; textSize = 12f; setTextColor(Color.parseColor("#A1A1B5")); gravity = Gravity.CENTER
        }, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(6) })
        return box.also { it.layoutParams = LinearLayout.LayoutParams(0, -2, 1f) }
    }

    private fun render() {
        val info = CallRegistry.current()
        if (info == null) { finish(); return }

        nameView.text = info.title
        numberView.text = if (info.name.isNotBlank()) Util.formatNumber(info.number) else if (info.voip) "Wi-Fi call" else "Phone call"
        statusView.text = when (info.state) {
            CallRegistry.State.RINGING -> if (info.voip) "Incoming Wi-Fi call…" else "Incoming call…"
            CallRegistry.State.DIALING -> "Calling…"
            CallRegistry.State.HOLDING -> "On hold"
            CallRegistry.State.ACTIVE -> {
                val s = ((System.currentTimeMillis() - info.connectedAt) / 1000).coerceAtLeast(0)
                "%d:%02d".format(s / 60, s % 60)
            }
            else -> "Ended"
        }

        // Rebuild buttons only when the layout actually changes, so taps are never swallowed.
        val key = "${info.id}|${info.state}|${info.muted}|${info.speaker}"
        if (key == shownKey) return
        shownKey = key
        row.removeAllViews()

        if (info.state == CallRegistry.State.RINGING) {
            row.addView(circleButton("✕", "Decline", Color.parseColor("#EF4444"), true) { CallController.reject(info.id) })
            row.addView(circleButton("✆", "Answer", Color.parseColor("#22C55E"), true) { CallController.answer(info.id) })
        } else {
            row.addView(circleButton(if (info.muted) "🔇" else "🎤", if (info.muted) "Unmute" else "Mute",
                if (info.muted) Color.parseColor("#FF8A00") else Color.parseColor("#2A2A3C")) {
                info.setMute?.invoke(!info.muted); CallRegistry.changed()
            })
            row.addView(circleButton("🔊", "Speaker",
                if (info.speaker) Color.parseColor("#FF8A00") else Color.parseColor("#2A2A3C")) {
                info.setSpeaker?.invoke(!info.speaker); CallRegistry.changed()
            })
            row.addView(circleButton("✕", "End", Color.parseColor("#EF4444"), true) { CallController.hangup(info.id) })
        }
    }

    companion object {
        fun open(ctx: Context) {
            ctx.startActivity(Intent(ctx, CallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}
