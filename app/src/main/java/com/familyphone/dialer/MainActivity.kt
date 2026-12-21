package com.familyphone.dialer

import android.Manifest
import android.app.role.RoleManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.telecom.TelecomManager
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity

class MainActivity : AppCompatActivity() {

    private lateinit var container: FrameLayout

    private val permLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            // Tell the web UI so it can retry whatever needed the permission (import, location…).
            WebHost.emit("perm")
        }

    private val roleLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
            WebHost.emit("dialerRole")
        }

    private val chooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
            val cb = WebHost.filePathCallback
            WebHost.filePathCallback = null
            cb?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        container = FrameLayout(this)
        setContentView(container)
        WebHost.attach(this, container)
        askStartupPermissions()
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        WebHost.emit("resume")
    }

    override fun onDestroy() {
        WebHost.detach(this)
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // Behave like a phone app: back sends the UI home rather than killing the WebView.
        moveTaskToBack(true)
    }

    /** tel: / DIAL intents from other apps (the role of a real dialer). */
    private fun handleIntent(i: Intent?) {
        val data: Uri = i?.data ?: return
        if (data.scheme == "tel") {
            WebHost.emit("dial", value = data.schemeSpecificPart ?: "")
        }
    }

    private fun askStartupPermissions() {
        val need = ArrayList<String>()
        if (!has(Manifest.permission.RECORD_AUDIO)) need += Manifest.permission.RECORD_AUDIO
        if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) {
            need += Manifest.permission.POST_NOTIFICATIONS
        }
        if (Build.VERSION.SDK_INT >= 31 && !has(Manifest.permission.BLUETOOTH_CONNECT)) {
            need += Manifest.permission.BLUETOOTH_CONNECT
        }
        if (need.isNotEmpty()) permLauncher.launch(need.toTypedArray())
    }

    fun askMicPermission() {
        if (!has(Manifest.permission.RECORD_AUDIO)) permLauncher.launch(arrayOf(Manifest.permission.RECORD_AUDIO))
    }

    fun askCallPermission() {
        if (!has(Manifest.permission.CALL_PHONE)) permLauncher.launch(arrayOf(Manifest.permission.CALL_PHONE))
    }

    fun askContactsPermission() {
        val need = listOf(Manifest.permission.READ_CONTACTS, Manifest.permission.READ_CALL_LOG).filter { !has(it) }
        if (need.isNotEmpty()) permLauncher.launch(need.toTypedArray()) else WebHost.emit("perm")
    }

    fun askLocationPermission() {
        val need = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).filter { !has(it) }
        if (need.isNotEmpty()) permLauncher.launch(need.toTypedArray()) else WebHost.emit("perm")
    }

    private fun has(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    /** Opens Android's own "Set as default Phone app" dialog. */
    fun requestDialerRole() {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                val rm = getSystemService(RoleManager::class.java)
                if (!rm.isRoleAvailable(RoleManager.ROLE_DIALER)) {
                    Toast.makeText(this, "This device has no Phone role to assign", Toast.LENGTH_LONG).show()
                    return
                }
                if (rm.isRoleHeld(RoleManager.ROLE_DIALER)) {
                    Toast.makeText(this, "Already the default phone app", Toast.LENGTH_SHORT).show()
                    return
                }
                roleLauncher.launch(rm.createRequestRoleIntent(RoleManager.ROLE_DIALER))
            } else {
                roleLauncher.launch(
                    Intent(TelecomManager.ACTION_CHANGE_DEFAULT_DIALER)
                        .putExtra(TelecomManager.EXTRA_CHANGE_DEFAULT_DIALER_PACKAGE_NAME, packageName))
            }
        } catch (e: Exception) {
            Toast.makeText(this, "Could not open the default-app dialog: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    fun openFileChooser(params: WebChromeClient.FileChooserParams): Boolean = try {
        chooserLauncher.launch(params.createIntent())
        true
    } catch (e: Exception) {
        WebHost.filePathCallback?.onReceiveValue(null)
        WebHost.filePathCallback = null
        false
    }
}
