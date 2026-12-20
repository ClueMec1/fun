package com.familyphone.dialer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.Person

object Notifs {
    const val CH_LISTENER = "listener"
    const val CH_INCOMING = "incoming"
    const val CH_ONGOING = "ongoing"
    const val CH_MSG = "messages"

    const val ID_LISTENER = 1
    const val ID_CALL = 2
    private var msgId = 100

    const val ACTION_ANSWER = "com.familyphone.dialer.ANSWER"
    const val ACTION_DECLINE = "com.familyphone.dialer.DECLINE"
    const val ACTION_HANGUP = "com.familyphone.dialer.HANGUP"
    const val EXTRA_ID = "call_id"

    fun init(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CH_LISTENER, ctx.getString(R.string.channel_listener), NotificationManager.IMPORTANCE_LOW)
                .apply { setShowBadge(false) })
        // We ring ourselves (self-managed calls are not rung by the system), so no channel sound.
        nm.createNotificationChannel(
            NotificationChannel(CH_INCOMING, ctx.getString(R.string.channel_incoming), NotificationManager.IMPORTANCE_HIGH)
                .apply { setSound(null, null); enableVibration(false); lockscreenVisibility = Notification.VISIBILITY_PUBLIC })
        nm.createNotificationChannel(
            NotificationChannel(CH_ONGOING, ctx.getString(R.string.channel_ongoing), NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(
            NotificationChannel(CH_MSG, ctx.getString(R.string.channel_messages), NotificationManager.IMPORTANCE_HIGH))
    }

    private fun mainIntent(ctx: Context): PendingIntent = PendingIntent.getActivity(
        ctx, 0, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun callScreen(ctx: Context, action: String? = null, id: String? = null, rc: Int = 10): PendingIntent {
        val i = Intent(ctx, CallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (action != null) i.action = action
        if (id != null) i.putExtra(EXTRA_ID, id)
        return PendingIntent.getActivity(ctx, rc, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun receiverIntent(ctx: Context, action: String, id: String, rc: Int): PendingIntent =
        PendingIntent.getBroadcast(
            ctx, rc,
            Intent(ctx, CallActionReceiver::class.java).setAction(action).putExtra(EXTRA_ID, id),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun person(info: CallRegistry.Info) = Person.Builder().setName(info.title).setImportant(true).build()

    fun listener(ctx: Context): Notification =
        NotificationCompat.Builder(ctx, CH_LISTENER)
            .setSmallIcon(R.drawable.ic_stat_call)
            .setContentTitle(ctx.getString(R.string.listener_title))
            .setContentText(ctx.getString(R.string.listener_text))
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(mainIntent(ctx))
            .build()

    fun incoming(ctx: Context, info: CallRegistry.Info): Notification =
        NotificationCompat.Builder(ctx, CH_INCOMING)
            .setSmallIcon(R.drawable.ic_stat_call)
            .setContentTitle(info.title)
            .setContentText(if (info.voip) "Incoming Wi-Fi call" else "Incoming call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            .setFullScreenIntent(callScreen(ctx, rc = 11), true)
            .setContentIntent(callScreen(ctx, rc = 12))
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(
                person(info),
                receiverIntent(ctx, ACTION_DECLINE, info.id, 13),
                callScreen(ctx, ACTION_ANSWER, info.id, 14)))
            .build()

    fun ongoing(ctx: Context, info: CallRegistry.Info): Notification =
        NotificationCompat.Builder(ctx, CH_ONGOING)
            .setSmallIcon(R.drawable.ic_stat_call)
            .setContentTitle(info.title)
            .setContentText(if (info.state == CallRegistry.State.DIALING) "Calling…" else "Ongoing call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setUsesChronometer(info.connectedAt > 0)
            .setWhen(if (info.connectedAt > 0) info.connectedAt else System.currentTimeMillis())
            .setContentIntent(callScreen(ctx, rc = 15))
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(
                person(info), receiverIntent(ctx, ACTION_HANGUP, info.id, 16)))
            .build()

    fun showIncoming(ctx: Context, info: CallRegistry.Info) {
        ctx.getSystemService(NotificationManager::class.java).notify(ID_CALL, incoming(ctx, info))
    }

    fun cancelCall(ctx: Context) {
        ctx.getSystemService(NotificationManager::class.java).cancel(ID_CALL)
    }

    /** Missed call / new message / new voicemail. */
    fun message(ctx: Context, title: String, text: String) {
        val n = NotificationCompat.Builder(ctx, CH_MSG)
            .setSmallIcon(R.drawable.ic_stat_call)
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(mainIntent(ctx))
            .build()
        ctx.getSystemService(NotificationManager::class.java).notify(msgId++, n)
        if (msgId > 400) msgId = 100
    }
}
