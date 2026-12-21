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

    private class SaveSession(
        val name: String, val mime: String, val out: OutputStream, val label: String, val finish: () -> Unit)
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
            .put("contactsGranted", ctx.checkSelfPermission(android.Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED)
            .put("callLogGranted", ctx.checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED)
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
                // One folder for the app, like WhatsApp: photos and videos show up in the
                // gallery under "Family Phone"; everything else goes to Downloads/Family Phone.
                val m = mime.lowercase()
                val collection: Uri
                val folder: String
                when {
                    m.startsWith("image/") -> {
                        collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                        folder = Environment.DIRECTORY_PICTURES + "/Family Phone"
                    }
                    m.startsWith("video/") -> {
                        collection = MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                        folder = Environment.DIRECTORY_MOVIES + "/Family Phone"
                    }
                    else -> {
                        collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI
                        folder = Environment.DIRECTORY_DOWNLOADS + "/Family Phone"
                    }
                }
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, safe)
                    put(MediaStore.MediaColumns.MIME_TYPE, mime.ifBlank { "application/octet-stream" })
                    put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val uri = ctx.contentResolver.insert(collection, values)!!
                val out = ctx.contentResolver.openOutputStream(uri)!!
                session = SaveSession(safe, mime, out, "$folder/$safe") {
                    val done = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                    ctx.contentResolver.update(uri, done, null, null)
                }
            } else {
                // Android 8-9: no scoped storage; keep files in the app's own folder.
                val dir = File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "FamilyPhone").apply { mkdirs() }
                session = SaveSession(safe, mime, FileOutputStream(File(dir, safe)), "FamilyPhone/$safe") {}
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
        return try { s.out.close(); s.finish(); s.label }
        catch (e: Exception) { "" }
    }

    // ---- import this phone's contacts and call history ---------------------------------

    private fun has(p: String) = ctx.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    /** US-style normalisation: +1 (555) 123-4567 and 5551234567 become the same 10 digits. */
    private fun normalise(raw: String): String {
        val plus = raw.trim().startsWith("+")
        val d = raw.filter { it.isDigit() }
        return when {
            d.length == 11 && d.startsWith("1") -> d.substring(1)
            d.length == 10 -> d
            plus -> "+$d"
            else -> d
        }
    }

    /** JSON array of {name, number}, or "NEED_PERMISSION" after asking Android to show the prompt. */
    @JavascriptInterface fun importContacts(): String {
        if (!has(android.Manifest.permission.READ_CONTACTS)) {
            main.post { WebHost.activity?.askContactsPermission() }
            return "NEED_PERMISSION"
        }
        val out = org.json.JSONArray()
        val seen = HashSet<String>()
        try {
            ctx.contentResolver.query(
                android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                arrayOf(
                    android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER),
                null, null,
                android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " COLLATE NOCASE ASC"
            )?.use { c ->
                val iName = c.getColumnIndex(android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
                val iNum = c.getColumnIndex(android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER)
                while (c.moveToNext() && out.length() < 5000) {
                    val num = normalise(c.getString(iNum) ?: continue)
                    if (num.length < 3 || !seen.add(num)) continue
                    out.put(JSONObject().put("name", c.getString(iName) ?: num).put("number", num))
                }
            }
        } catch (e: Exception) { return "[]" }
        return out.toString()
    }

    /** JSON array of {id, number, name, type(incoming|outgoing|missed), ts, dur}. */
    @JavascriptInterface fun importCallLog(limit: Int): String {
        if (!has(android.Manifest.permission.READ_CALL_LOG)) {
            main.post { WebHost.activity?.askContactsPermission() }
            return "NEED_PERMISSION"
        }
        val out = org.json.JSONArray()
        try {
            ctx.contentResolver.query(
                android.provider.CallLog.Calls.CONTENT_URI,
                arrayOf(
                    android.provider.CallLog.Calls._ID, android.provider.CallLog.Calls.NUMBER,
                    android.provider.CallLog.Calls.CACHED_NAME, android.provider.CallLog.Calls.TYPE,
                    android.provider.CallLog.Calls.DATE, android.provider.CallLog.Calls.DURATION),
                null, null, android.provider.CallLog.Calls.DATE + " DESC"
            )?.use { c ->
                while (c.moveToNext() && out.length() < limit.coerceIn(1, 1000)) {
                    val type = when (c.getInt(3)) {
                        android.provider.CallLog.Calls.OUTGOING_TYPE -> "outgoing"
                        android.provider.CallLog.Calls.INCOMING_TYPE -> "incoming"
                        android.provider.CallLog.Calls.VOICEMAIL_TYPE -> "voicemail"
                        else -> "missed"
                    }
                    val number = normalise(c.getString(1) ?: "")
                    if (number.isBlank()) continue
                    out.put(JSONObject()
                        .put("id", c.getLong(0)).put("number", number)
                        .put("name", c.getString(2) ?: "").put("type", type)
                        .put("ts", c.getLong(4)).put("dur", c.getLong(5)))
                }
            }
        } catch (e: Exception) { return "[]" }
        return out.toString()
    }

    // ---- location sharing ----------------------------------------------------------------

    @JavascriptInterface fun requestLocation() { main.post { WebHost.activity?.askLocationPermission() } }

    @JavascriptInterface fun openMap(lat: Double, lng: Double, label: String) {
        main.post {
            try {
                val q = Uri.encode("$lat,$lng(${label.take(40)})")
                ctx.startActivity(
                    Intent(Intent.ACTION_VIEW, Uri.parse("geo:$lat,$lng?q=$q")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) {
                try {
                    ctx.startActivity(Intent(Intent.ACTION_VIEW,
                        Uri.parse("https://www.google.com/maps/search/?api=1&query=$lat,$lng")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (e2: Exception) { }
            }
        }
    }
}
