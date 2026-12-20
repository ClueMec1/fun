package com.familyphone.dialer

import android.content.Context
import android.content.SharedPreferences

object Util {
    /** 10-digit virtual numbers are shown like a US phone number. */
    fun formatNumber(n: String): String {
        val d = n.filter { it.isDigit() }
        return if (d.length == 10) "(${d.substring(0, 3)}) ${d.substring(3, 6)}-${d.substring(6)}" else n
    }
}

object Prefs {
    private fun sp(c: Context): SharedPreferences =
        c.applicationContext.getSharedPreferences("familyphone", Context.MODE_PRIVATE)

    /** True once the user signed in and wants the background listener running. */
    fun listen(c: Context) = sp(c).getBoolean("listen", false)
    fun setListen(c: Context, v: Boolean) = sp(c).edit().putBoolean("listen", v).apply()

    /** "Max reliability": hold a partial CPU wake lock + Wi-Fi lock while listening. */
    fun reliable(c: Context) = sp(c).getBoolean("reliable", true)
    fun setReliable(c: Context, v: Boolean) = sp(c).edit().putBoolean("reliable", v).apply()
}
