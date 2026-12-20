package com.familyphone.dialer

import android.app.NotificationManager
import android.app.role.RoleManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.telecom.TelecomManager
import android.telephony.TelephonyManager
import android.util.Base64
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.util.UUID

/** Everything the bundled web UI can ask the Android shell to do. Exposed as window.NativeBridge. */
class NativeBridge(private val ctx: Context) {
    private val main = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val ttsQueue = ArrayList<() -> Unit>()

    private class SaveSession(val name: String, val mime: String, val out: OutputStream, val finish: () -> Unit)
    private val saves = HashMap<String, SaveSession>()

    // ---- lifecycle / state --------------------------------------------------------------

    @JavascriptInterface fun jsReady() { WebHost.markReady() }

    @JavascriptInterface fun info(): String {
        val pm = ctx.getSystemService(PowerManager::class.java)
        val nm = ctx.getSystemService(NotificationManager::class.java)
        val tel = ctx.getSystemService(TelephonyManager::class.java)
        val hasSim = ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY) &&
                tel?.simState == TelephonyManager.SIM_STATE_READY
        return JSONObject()
            .put("sdk", Build.VERSION.SDK_INT)
            .put("model", Build.MODEL)
            .put("isDefaultDialer", isDefaultDialer())
            .put("listening", Prefs.listen(ctx))
            .put("serviceRunning", ListenerService.running)
            .put("reliable", Prefs.reliable(ctx))
            .put("batteryExempt", pm?.isIgnoringBatteryOptimizations(ctx.packageName) == true)
            .put("hasSim", hasSim)
            .put("fullScreenOk", Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent())
            .put("micGranted", ctx.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
            .toString()
    }

    private fun isDefaultDialer(): Boolean =
        if (Build.VERSION.SDK_INT >= 29)
            ctx.getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_DIALER)
        else
            ctx.getSystemService(TelecomManager::class.java).defaultDialerPackage == ctx.packageName

    // ---- default phone app / background reliability -------------------------------------

    @JavascriptInterface fun requestDefaultDialer() { main.post { WebHost.activity?.requestDialerRole() } }
    @JavascriptInterface fun requestMic() { main.post { WebHost.activity?.askMicPermission() } }

    @JavascriptInterface fun setListening(on: Boolean) {
        Prefs.setListen(ctx, on)
        main.post { if (on) ListenerService.start(ctx) else ListenerService.stop(ctx) }
    }

    @JavascriptInterface fun setReliable(on: Boolean) {
        Prefs.setReliable(ctx, on)
        main.post { if (Prefs.listen(ctx)) ListenerService.start(ctx) }
    }

    @JavascriptInterface fun requestBatteryExemption() {
        main.post {
            try {
                ctx.startActivity(
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${ctx.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) { openAppSettings() }
        }
    }

    @JavascriptInterface fun requestFullScreenIntent() {
        main.post {
            try {
                if (Build.VERSION.SDK_INT >= 34) {
                    ctx.startActivity(
                        Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${ctx.packageName}"))
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            } catch (e: Exception) { openAppSettings() }
        }
    }

    @JavascriptInterface fun openAppSettings() {
        main.post {
            ctx.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    // ---- calls --------------------------------------------------------------------------

    @JavascriptInterface fun incomingCall(id: String, number: String, name: String) {
        main.post { CallController.incoming(id, number, name) }
    }

    @JavascriptInterface fun outgoingCall(id: String, number: String, name: String) {
        main.post { CallController.outgoing(id, number, name) }
    }

    @JavascriptInterface fun callActive(id: String) { main.post { CallController.onActive(id) } }
    @JavascriptInterface fun callEnded(id: String, reason: String) { main.post { CallController.onEnded(id, reason) } }

    /** Carrier call through Telecom (only works on a device that has a working SIM). */
    @JavascriptInterface fun placeCarrierCall(number: String): Boolean {
        val digits = number.filter { it.isDigit() || it == '+' }
        if (digits.isEmpty()) return false
        if (ctx.checkSelfPermission(android.Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) {
            main.post { WebHost.activity?.askCallPermission() }
            return false
        }
        return try {
            ctx.getSystemService(TelecomManager::class.java).placeCall(Uri.fromParts("tel", digits, null), null)
            true
        } catch (e: Exception) { false }
    }

    // ---- notifications ------------------------------------------------------------------

    @JavascriptInterface fun notify(title: String, text: String) { Notifs.message(ctx, title, text) }

    // ---- text-to-speech greeting (synthesised to a WAV so JS can send it over WebRTC) ----

    @JavascriptInterface fun ttsToFile(reqId: String, text: String) {
        val clipped = text.take(400)
        main.post { whenTtsReady { synth(reqId, clipped) } }
    }

    private fun whenTtsReady(block: () -> Unit) {
        if (ttsReady) { block(); return }
        ttsQueue.add(block)
        if (tts == null) {
            tts = TextToSpeech(ctx.applicationContext) { status ->
                ttsReady = status == TextToSpeech.SUCCESS
                val q = ArrayList(ttsQueue); ttsQueue.clear()
                if (ttsReady) q.forEach { it() }
                else WebHost.evalRaw("window.FP&&window.FP.onTts&&window.FP.onTts('fail',null)")
            }
        }
    }

    private fun synth(reqId: String, text: String) {
        val t = tts ?: return
        val f = File(ctx.cacheDir, "tts_${UUID.randomUUID()}.wav")
        t.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
            override fun onStart(id: String?) {}
            override fun onDone(id: String?) {
                val b64 = try { Base64.encodeToString(f.readBytes(), Base64.NO_WRAP) } catch (e: Exception) { null }
                f.delete()
                deliverTts(reqId, b64)
            }
            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) { f.delete(); deliverTts(reqId, null) }
        })
        val r = t.synthesizeToFile(text, null, f, reqId)
        if (r != TextToSpeech.SUCCESS) deliverTts(reqId, null)
    }

    private fun deliverTts(reqId: String, b64: String?) {
        val arg = if (b64 == null) "null" else "'$b64'"
        WebHost.evalRaw("window.FP&&window.FP.onTts&&window.FP.onTts('$reqId',$arg)")
    }

    // ---- saving files to the device (chunked so large files do not blow the JS bridge) ---

    @JavascriptInterface fun saveBegin(name: String, mime: String): String {
        val safe = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").ifBlank { "file" }
        val token = UUID.randomUUID().toString()
        return try {
            val session: SaveSession
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safe)
                    put(MediaStore.Downloads.MIME_TYPE, mime.ifBlank { "application/octet-stream" })
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/FamilyPhone")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
                val out = ctx.contentResolver.openOutputStream(uri)!!
                session = SaveSession(safe, mime, out) {
                    val done = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
                    ctx.contentResolver.update(uri, done, null, null)
                }
            } else {
                val dir = File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "FamilyPhone").apply { mkdirs() }
                session = SaveSession(safe, mime, FileOutputStream(File(dir, safe))) {}
            }
            saves[token] = session
            token
        } catch (e: Exception) { "" }
    }

    @JavascriptInterface fun saveChunk(token: String, b64: String): Boolean = try {
        saves[token]!!.out.write(Base64.decode(b64, Base64.DEFAULT)); true
    } catch (e: Exception) { saves.remove(token); false }

    @JavascriptInterface fun saveEnd(token: String): String {
        val s = saves.remove(token) ?: return ""
        return try { s.out.close(); s.finish(); if (Build.VERSION.SDK_INT >= 29) "Downloads/FamilyPhone/${s.name}" else s.name }
        catch (e: Exception) { "" }
    }
}
