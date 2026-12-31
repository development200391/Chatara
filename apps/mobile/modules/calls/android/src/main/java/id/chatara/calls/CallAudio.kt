package id.chatara.calls

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.os.Build
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator

/** Ke mana suara panggilan keluar, dan dering selama aplikasinya terbuka. */
internal class CallAudio(private val context: Context) {
  private val manager = context.getSystemService(AudioManager::class.java)
  private val vibrator = context.getSystemService(Vibrator::class.java)
  private var ringtone: Ringtone? = null
  private var waitingTone: ToneGenerator? = null

  /** Mematikan layar selama HP menempel di telinga. */
  private val nearEar: PowerManager.WakeLock? =
    context.getSystemService(PowerManager::class.java).let { power ->
      val level = PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK
      if (!power.isWakeLockLevelSupported(level)) return@let null
      power.newWakeLock(level, "chatara:telepon").apply { setReferenceCounted(false) }
    }

  fun ring() {
    if (ringtone != null) return
    val uri = RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_RINGTONE)
    ringtone = RingtoneManager.getRingtone(context, uri)?.apply {
      audioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) isLooping = true
      play()
    }
    if (manager.ringerMode == AudioManager.RINGER_MODE_SILENT) return
    val pattern = longArrayOf(0, 1000, 1000)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0))
    } else {
      @Suppress("DEPRECATION")
      vibrator.vibrate(pattern, 0)
    }
  }

  fun stopRinging() {
    ringtone?.stop()
    ringtone = null
    vibrator.cancel()
  }

  /** Nada tunggu untuk penelepon, selama belum diangkat. */
  fun setWaiting(isWaiting: Boolean) {
    waitingTone?.release()
    waitingTone = null
    if (!isWaiting) return
    waitingTone = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 60).apply {
      startTone(ToneGenerator.TONE_SUP_RINGTONE)
    }
  }

  @Suppress("DEPRECATION")
  fun start() {
    manager.requestAudioFocus(
      null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
    )
    manager.mode = AudioManager.MODE_IN_COMMUNICATION
  }

  @SuppressLint("WakelockTimeout")
  fun setSpeaker(isOn: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val outputs = manager.availableCommunicationDevices
      val order = if (isOn) speaker + privateOutputs else privateOutputs + speaker
      order.firstNotNullOfOrNull { type -> outputs.find { it.type == type } }
        ?.let(manager::setCommunicationDevice)
    } else {
      @Suppress("DEPRECATION")
      manager.isSpeakerphoneOn = isOn
    }
    if (isOn) nearEar?.release() else nearEar?.acquire()
  }

  @Suppress("DEPRECATION")
  fun stop() {
    setWaiting(false)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      manager.clearCommunicationDevice()
    } else {
      manager.isSpeakerphoneOn = false
    }
    if (nearEar?.isHeld == true) nearEar.release()
    manager.mode = AudioManager.MODE_NORMAL
    manager.abandonAudioFocus(null)
  }

  private companion object {
    val speaker = listOf(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)

    /** Headset yang sedang tersambung didahulukan. */
    val privateOutputs = listOf(
      AudioDeviceInfo.TYPE_BLE_HEADSET,
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_USB_HEADSET,
      AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
    )
  }
}
