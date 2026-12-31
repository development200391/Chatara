package id.chatara.calls

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** Aplikasinya dibuka dari notifikasi panggilan. */
internal object CallOpener {
  const val OPEN = "id.chatara.calls.OPEN"
  const val ANSWER = "id.chatara.calls.ANSWER"

  /** Belum diambil oleh `CallsModule`. */
  private var opened: Bundle? = null
  var onOpen: (() -> Unit)? = null

  fun take(): Bundle? = opened.also { opened = null }

  fun handle(activity: Activity?, intent: Intent) {
    if (intent.action != OPEN && intent.action != ANSWER) return
    // Dibuka lagi dari daftar aplikasi terakhir, jauh setelah panggilannya selesai.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    val call = CallInfo.from(intent) ?: return
    val isAnswered = intent.action == ANSWER
    if (activity != null) {
      if (isAnswered) CallNotices.stopRinging(activity, call.id)
      leaving?.let { activity.lifecycle?.removeObserver(it) }
      val keyguard = activity.getSystemService(KeyguardManager::class.java)
      if (keyguard.isKeyguardLocked) setHidden(activity, true)
      showOverLock(activity, true)
    }
    opened = call.toBundle().apply { putBoolean("isAnswered", isAnswered) }
    onOpen?.invoke()
  }

  /** Latar jendela yang biasa, selama diganti. */
  private var background: Drawable? = null

  /** Halaman terakhirnya tidak boleh sempat terlihat sebelum tertutup layar panggilan. */
  fun setHidden(activity: Activity, isHidden: Boolean) {
    val content = activity.findViewById<View>(android.R.id.content) ?: return
    if (isHidden == (content.visibility == View.INVISIBLE)) return
    content.visibility = if (isHidden) View.INVISIBLE else View.VISIBLE
    if (isHidden) background = activity.window.decorView.background
    // Warna layar panggilan, supaya tidak berkedip putih.
    activity.window.setBackgroundDrawable(
      if (isHidden) ColorDrawable(Color.parseColor("#1F0A1A")) else background
    )
  }

  private val Activity.lifecycle: Lifecycle?
    get() = (this as? LifecycleOwner)?.lifecycle

  /** Selama layarnya sedang ditutup. Batal kalau ada panggilan baru. */
  private var leaving: DefaultLifecycleObserver? = null

  fun leave(activity: Activity, isLocked: Boolean) {
    val lifecycle = activity.lifecycle
    if (!isLocked || lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) != true) {
      showOverLock(activity, false)
      return
    }
    // Masih terlihat sebentar selama bergeser keluar.
    setHidden(activity, true)
    val observer = object : DefaultLifecycleObserver {
      override fun onStop(owner: LifecycleOwner) {
        lifecycle.removeObserver(this)
        // Kalau dicabut bersamaan dengan mundurnya, layar kuncinya baru kembali setelah 5 detik.
        showOverLock(activity, false)
        setHidden(activity, false)
      }
    }
    leaving = observer
    lifecycle.addObserver(observer)
    activity.moveTaskToBack(true)
  }

  /** Hanya selama ada panggilan, supaya chat tidak terlihat di HP yang terkunci. */
  private fun showOverLock(activity: Activity, isShown: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      activity.setShowWhenLocked(isShown)
      activity.setTurnScreenOn(isShown)
      return
    }
    @Suppress("DEPRECATION")
    val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
      WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
    if (isShown) activity.window.addFlags(flags) else activity.window.clearFlags(flags)
  }
}

/** Ditemukan sendiri oleh Expo dari nama filenya. */
class CallsPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context) =
    listOf(object : ReactActivityLifecycleListener {
      private var activity: Activity? = null

      override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
        this.activity = activity
        if (savedInstanceState == null) CallOpener.handle(activity, activity.intent)
      }

      override fun onNewIntent(intent: Intent): Boolean {
        CallOpener.handle(activity, intent)
        return false
      }

      override fun onDestroy(activity: Activity) {
        this.activity = null
      }
    })
}
