package id.chatara.calls

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * Menjalankan kode Chatara tanpa membuka aplikasinya. Dipakai untuk mengakhiri panggilan dari
 * notifikasi, dan supaya panggilannya tetap jalan selama aplikasinya di latar belakang.
 */
class CallService : HeadlessJsTaskService() {
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    super.onStartCommand(intent, flags, startId)
    // Kalau prosesnya mati, panggilannya juga sudah berakhir.
    return START_NOT_STICKY
  }

  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val call = CallInfo.from(intent) ?: return null
    val isOngoing = intent?.action == KEEP
    if (isOngoing) {
      val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
      } else {
        0
      }
      ServiceCompat.startForeground(
        this, CallNotices.ONGOING_ID, CallNotices.ongoing(this, call), type
      )
    } else {
      CallNotices.stopRinging(this, call.id)
    }
    val data = Arguments.fromBundle(call.toBundle())
    val timeout = if (isOngoing) 0L else END_TIMEOUT_MS
    return HeadlessJsTaskConfig(if (isOngoing) KEEP else END, data, timeout, true)
  }

  companion object {
    /** Juga nama tugasnya di `src/calls/tasks.ts`. */
    private const val KEEP = "ChataraKeepCall"
    private const val END = "ChataraEndCall"
    private const val END_TIMEOUT_MS = 20_000L

    private fun intentOf(context: Context, action: String, call: CallInfo) =
      call.putInto(Intent(context, CallService::class.java).setAction(action))

    /** Menolak, atau menutup panggilan yang sedang berjalan. */
    fun end(context: Context, call: CallInfo): PendingIntent = PendingIntent.getService(
      context,
      0,
      intentOf(context, END, call),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    fun keep(context: Context, call: CallInfo) =
      ContextCompat.startForegroundService(context, intentOf(context, KEEP, call))
  }
}
