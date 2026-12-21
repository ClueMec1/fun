package com.familyphone.dialer

import android.annotation.SuppressLint
import android.content.Context
import android.content.ContextWrapper
import android.content.MutableContextWrapper
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

/**
 * Owns the one WebView for the whole process. It lives in the Application (not an Activity)
 * so the Firebase signaling connection and WebRTC calls survive the UI being closed while
 * the foreground service keeps the process alive. Activities just borrow it for display.
 */
object WebHost {
    private const val TAG = "WebHost"
    const val HOST = "appassets.androidplatform.net"
    const val START_URL = "https://$HOST/assets/index.html"

    private val main = Handler(Looper.getMainLooper())
    private var web: WebView? = null
    private var ctxWrapper: MutableContextWrapper? = null
    private var jsReady = false
    private val queue = ArrayList<String>()

    var activity: MainActivity? = null
    var filePathCallback: ValueCallback<Array<Uri>>? = null

    @SuppressLint("SetJavaScriptEnabled")
    fun get(app: Context): WebView {
        web?.let { return it }
        val appCtx = app.applicationContext
        val wrapper = MutableContextWrapper(appCtx)
        ctxWrapper = wrapper
        val w = WebView(wrapper)
        web = w

        if (appCtx.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportZoom(false)
        }
        w.setBackgroundColor(0xFF0B0B12.toInt())
        w.overScrollMode = WebView.OVER_SCROLL_NEVER

        val loader = WebViewAssetLoader.Builder()
            .setDomain(HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(appCtx))
            .build()

        w.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.host != HOST // never navigate away from the bundled UI

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                jsReady = false
            }
        }

        w.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                if (request.origin.host != HOST) { request.deny(); return }
                val wanted = request.resources.filter { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
                val granted = androidx.core.content.ContextCompat.checkSelfPermission(
                    appCtx, android.Manifest.permission.RECORD_AUDIO) ==
                        android.content.pm.PackageManager.PERMISSION_GRANTED
                if (wanted.isNotEmpty() && granted) request.grant(wanted.toTypedArray())
                else {
                    request.deny()
                    activity?.askMicPermission()
                }
            }

            // navigator.geolocation (location sharing in chat)
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: android.webkit.GeolocationPermissions.Callback) {
                val ok = androidx.core.content.ContextCompat.checkSelfPermission(
                    appCtx, android.Manifest.permission.ACCESS_FINE_LOCATION) ==
                        android.content.pm.PackageManager.PERMISSION_GRANTED ||
                        androidx.core.content.ContextCompat.checkSelfPermission(
                            appCtx, android.Manifest.permission.ACCESS_COARSE_LOCATION) ==
                        android.content.pm.PackageManager.PERMISSION_GRANTED
                if (origin.contains(HOST) && ok) callback.invoke(origin, true, false)
                else {
                    callback.invoke(origin, false, false)
                    activity?.askLocationPermission()
                }
            }

            override fun onShowFileChooser(
                view: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                val a = activity ?: return false
                filePathCallback?.onReceiveValue(null)
                filePathCallback = cb
                return a.openFileChooser(params)
            }

            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.d(TAG, "${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                return true
            }
        }

        w.addJavascriptInterface(NativeBridge(appCtx), "NativeBridge")
        w.loadUrl(START_URL)
        return w
    }

    fun attach(act: MainActivity, container: ViewGroup) {
        val w = get(act)
        activity = act
        ctxWrapper?.setBaseContext(act)
        (w.parent as? ViewGroup)?.removeView(w)
        container.addView(w, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        w.onResume()
        w.resumeTimers()
    }

    /** Detach but keep the WebView running (no onPause) so signaling and calls continue. */
    fun detach(act: MainActivity) {
        val w = web ?: return
        (w.parent as? ViewGroup)?.removeView(w)
        if (activity === act) activity = null
        ctxWrapper?.setBaseContext(act.applicationContext)
        w.resumeTimers()
    }

    // ---- native -> JS -------------------------------------------------------------------

    fun emit(type: String, id: String? = null, value: Any? = null, extra: Map<String, Any?>? = null) {
        val o = JSONObject().put("type", type)
        if (id != null) o.put("id", id)
        if (value != null) o.put("value", value)
        extra?.forEach { (k, v) -> o.put(k, v) }
        post(o.toString())
    }

    private fun post(json: String) {
        main.post {
            if (!jsReady) { queue.add(json); return@post }
            web?.evaluateJavascript("window.FP&&window.FP.onNative($json)", null)
        }
    }

    /** Called by JS once window.FP exists. */
    fun markReady() {
        main.post {
            jsReady = true
            val w = web ?: return@post
            queue.forEach { w.evaluateJavascript("window.FP&&window.FP.onNative($it)", null) }
            queue.clear()
        }
    }

    fun evalRaw(js: String) { main.post { web?.evaluateJavascript(js, null) } }
}
