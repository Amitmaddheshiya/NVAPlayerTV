package com.nvaplayer.signage

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import androidx.core.content.ContextCompat
import android.os.Bundle
import android.view.View
import android.content.Intent
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.widget.Toast

class MainActivity : ReactActivity() {

  companion object {
    private const val REOPEN_DELAY_MS = 2000L
    private const val REOPEN_REQ_CODE = 7201
    private const val PREFS_NAME = "kiosk_prefs"
    private const val KEY_AUTO_REOPEN_ENABLED = "auto_reopen_enabled"
    private const val KEY_AUTO_REOPEN_MANUAL_OFF = "auto_reopen_manual_off"
    private const val KEY_LICENSE_ACTIVATED = "license_activated"
    private const val EXTRA_SKIP_AUTO_REOPEN_RESTORE_ONCE = "skip_auto_reopen_restore_once"
  }

  private val reopenHandler = Handler(Looper.getMainLooper())
  private var skipAutoReopenRestoreThisLaunch = false
  private var suppressNextBackKeyUp = false
  private val reopenRunnable = Runnable {
    if (!isAutoReopenEnabled()) return@Runnable
    try {
      val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
      launchIntent?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      if (launchIntent != null) {
        startActivity(launchIntent)
      }
    } catch (_: Exception) {
      // Alarm receiver fallback is also scheduled.
    }
  }

  override fun getMainComponentName(): String = "NVAPlayerSignage"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    skipAutoReopenRestoreThisLaunch =
      intent?.getBooleanExtra(EXTRA_SKIP_AUTO_REOPEN_RESTORE_ONCE, false) == true
    restoreAutoReopenOnLaunchIfNeeded()
    
    window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    val keepAliveIntent = Intent(this, KioskKeepAliveService::class.java)
    ContextCompat.startForegroundService(this, keepAliveIntent)
    hideSystemUI()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
  }

  override fun onResume() {
    super.onResume()
    // Do NOT restore auto-reopen here: onResume fires after every pause
    // (Wi-Fi settings, permission dialogs, etc.) and would silently
    // re-enable auto-reopen after the user disabled it via long-press BACK.
    // Restore happens once per fresh launch in onCreate.
    cancelScheduledReopen()
    hideSystemUI()
  }

  override fun onPause() {
    super.onPause()
    scheduleReopen()
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    scheduleReopen()
  }

  override fun onDestroy() {
    reopenHandler.removeCallbacks(reopenRunnable)
    cancelScheduledReopen()
    super.onDestroy()
  }


override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
        window.decorView.systemUiVisibility =
            (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            or View.SYSTEM_UI_FLAG_FULLSCREEN
            or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
    }
}

  private fun hideSystemUI() {
    window.decorView.systemUiVisibility =
      View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
      View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
      View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
      View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
      View.SYSTEM_UI_FLAG_FULLSCREEN or
      View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
  }

  private fun scheduleReopen() {
    cancelScheduledReopen()
    val prefs = getPrefs()
    val autoReopenEnabled = prefs.getBoolean(KEY_AUTO_REOPEN_ENABLED, false)
    val licenseActivated = prefs.getBoolean(KEY_LICENSE_ACTIVATED, false)
    val autoReopenManualOff = prefs.getBoolean(KEY_AUTO_REOPEN_MANUAL_OFF, true)

    if (licenseActivated && autoReopenEnabled && !autoReopenManualOff) {
      reopenHandler.postDelayed(reopenRunnable, REOPEN_DELAY_MS)
      val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
      val pendingIntent = buildReopenPendingIntent()
      val triggerAt = SystemClock.elapsedRealtime() + REOPEN_DELAY_MS
      alarmManager.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent)
    }
  }

  private fun cancelScheduledReopen() {
    reopenHandler.removeCallbacks(reopenRunnable)
    val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pendingIntent = buildReopenPendingIntent()
    alarmManager.cancel(pendingIntent)
  }

  fun cancelScheduledReopenFromJs() {
    cancelScheduledReopen()
  }

  private fun buildReopenPendingIntent(): PendingIntent {
    val intent = Intent(this, ReopenReceiver::class.java).apply {
      action = KioskKeepAliveService.ACTION_REOPEN_ALARM
      `package` = packageName
    }
    return PendingIntent.getBroadcast(
      this,
      REOPEN_REQ_CODE,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  override fun onBackPressed() {
    // Disable back
  }

  override fun onKeyLongPress(keyCode: Int, event: KeyEvent?): Boolean {
    // Long-press OK/Center: toggle auto reopen ON/OFF.
    if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) {
      val enabled = !isAutoReopenEnabled()
      setAutoReopenEnabled(enabled)
      if (!enabled) {
        cancelScheduledReopen()
      }
      Toast.makeText(
        this,
        if (enabled) "Auto reopen enabled" else "Auto reopen disabled",
        Toast.LENGTH_SHORT
      ).show()
      return true
    }

    // Long-press BACK disables auto-reopen and closes the app. The keep-alive
    // service and reopen alarms all check isAutoReopenEnabled(), so nothing
    // relaunches the app until the user opens it manually again (onCreate
    // re-enables auto-reopen on that fresh launch).
    if (keyCode == KeyEvent.KEYCODE_BACK) {
      suppressNextBackKeyUp = true
      setAutoReopenEnabled(false)
      cancelScheduledReopen()
      Toast.makeText(this, "Auto reopen disabled", Toast.LENGTH_SHORT).show()
      reopenHandler.postDelayed({ finishAndRemoveTask() }, 800L)
      return true
    }

    return super.onKeyLongPress(keyCode, event)
  }

  override fun onKeyUp(keyCode: Int, event: KeyEvent?): Boolean {
    if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
      DeviceIdModule.emitRemoteKeyEvent("down", 1)
      return true
    }
    if (keyCode == KeyEvent.KEYCODE_BACK) {
      if (suppressNextBackKeyUp) {
        suppressNextBackKeyUp = false
        return true
      }
      DeviceIdModule.emitRemoteKeyEvent("back", 1)
      return true
    }
    return super.onKeyUp(keyCode, event)
  }

  private fun getPrefs() = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  private fun restoreAutoReopenOnLaunchIfNeeded() {
    try {
      if (skipAutoReopenRestoreThisLaunch) {
        return
      }
      if (getPrefs().getBoolean(KEY_LICENSE_ACTIVATED, false)) {
        setAutoReopenEnabled(true)
      } else {
        setAutoReopenEnabled(false)
      }
    } catch (_: Exception) {
    }
  }

  private fun isAutoReopenEnabled(): Boolean {
    val prefs = getPrefs()
    return prefs.getBoolean(KEY_LICENSE_ACTIVATED, false) &&
      prefs.getBoolean(KEY_AUTO_REOPEN_ENABLED, false) &&
      !prefs.getBoolean(KEY_AUTO_REOPEN_MANUAL_OFF, true)
  }

  private fun setAutoReopenEnabled(enabled: Boolean) {
    getPrefs().edit()
      .putBoolean(KEY_AUTO_REOPEN_ENABLED, enabled)
      .putBoolean(KEY_AUTO_REOPEN_MANUAL_OFF, !enabled)
      .apply()
  }

}
