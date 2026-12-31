package id.chatara.calls

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import java.util.concurrent.ConcurrentHashMap

/** Notifikasi panggilan masuk dan panggilan yang sedang berjalan. */
internal object CallNotices {
  const val ONGOING_ID = 2
  private const val RINGING_ID = 1
  private const val RINGING_CHANNEL = "panggilan"
  private const val ONGOING_CHANNEL = "panggilan-berjalan"

  /** Sama dengan `RING_SECONDS`. Berhenti sendiri kalau kabar berakhirnya tidak sampai. */
  private const val RING_MS = 45_000L

  private val handled = ConcurrentHashMap.newKeySet<String>()

  /**
   * Berdering lewat notifikasi, supaya tetap berbunyi walau sistem menghentikan aplikasinya.
   * Dipanggil dua kali untuk panggilan yang sama tidak mengulang deringnya.
   */
  @Suppress("MissingPermission")
  fun ring(context: Context, call: CallInfo) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    val sound = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    manager.createNotificationChannel(
      NotificationChannelCompat
        .Builder(RINGING_CHANNEL, NotificationManagerCompat.IMPORTANCE_HIGH)
        .setName("Panggilan masuk")
        .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), sound)
        .setVibrationEnabled(true)
        .setVibrationPattern(longArrayOf(0, 1000, 1000))
        .build()
    )

    val open = openApp(context, call, isAnswered = false)
    val style = NotificationCompat.CallStyle.forIncomingCall(
      personOf(call),
      CallService.end(context, call),
      openApp(context, call, isAnswered = true)
    )
    val isVideo = call.kind == "video"
    val notification = builder(context, RINGING_CHANNEL)
      .setContentText(if (isVideo) "Panggilan video masuk" else "Panggilan suara masuk")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setTimeoutAfter(RING_MS)
      .setContentIntent(open)
      .setFullScreenIntent(open, true)
      .setStyle(style.setIsVideo(isVideo))
      .build()
    // Bunyinya diulang sampai notifikasinya hilang.
    notification.flags = notification.flags or Notification.FLAG_INSISTENT
    manager.notify(call.id, RINGING_ID, notification)
  }

  fun hideRinging(context: Context, id: String) =
    NotificationManagerCompat.from(context).cancel(id, RINGING_ID)

  /** Sudah diangkat, ditolak, atau berakhir. */
  fun stopRinging(context: Context, id: String) {
    handled.add(id)
    hideRinging(context, id)
  }

  /** Kiriman dari Google bisa baru sampai setelah panggilannya selesai diurus. */
  fun isHandled(id: String): Boolean = id in handled

  /** Tampil selama berbicara, dan membuat aplikasinya tetap hidup di latar belakang. */
  fun ongoing(context: Context, call: CallInfo): Notification {
    NotificationManagerCompat.from(context).createNotificationChannel(
      NotificationChannelCompat
        .Builder(ONGOING_CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
        .setName("Panggilan yang sedang berjalan")
        .build()
    )
    val style =
      NotificationCompat.CallStyle.forOngoingCall(personOf(call), CallService.end(context, call))
    return builder(context, ONGOING_CHANNEL)
      .setContentText(if (call.kind == "video") "Panggilan video" else "Panggilan suara")
      .setOngoing(true)
      .setContentIntent(openApp(context, call, isAnswered = false))
      .setStyle(style)
      .build()
  }

  private fun builder(context: Context, channel: String): NotificationCompat.Builder {
    val resources = context.resources
    // Dibuat oleh expo-notifications dari app.json.
    val icon = resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return NotificationCompat.Builder(context, channel)
      .setSmallIcon(if (icon != 0) icon else context.applicationInfo.icon)
      .setCategory(NotificationCompat.CATEGORY_CALL)
  }

  private fun personOf(call: CallInfo) =
    Person.Builder().setName(call.title).setImportant(true).build()

  private fun openApp(context: Context, call: CallInfo, isAnswered: Boolean): PendingIntent {
    val launcher = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val intent = Intent(if (isAnswered) CallOpener.ANSWER else CallOpener.OPEN)
      .setComponent(launcher?.component)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      0,
      call.putInto(intent),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }
}
