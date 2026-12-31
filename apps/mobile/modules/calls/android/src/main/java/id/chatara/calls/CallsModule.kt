package id.chatara.calls

import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Bagian panggilan yang hanya bisa dikerjakan sistem Android. */
class CallsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val audio by lazy { CallAudio(context) }
  private val keyguard: KeyguardManager
    get() = context.getSystemService(KeyguardManager::class.java)
  private val isLocked: Boolean
    get() = keyguard.isKeyguardLocked

  override fun definition() = ModuleDefinition {
    Name("ChataraCalls")

    Events("onOpen")

    OnCreate { CallOpener.onOpen = { sendEvent("onOpen") } }
    OnDestroy { CallOpener.onOpen = null }

    Function("takeOpened") { CallOpener.take() }
    Function("isLocked") { isLocked }

    /** Lewat notifikasi, atau langsung kalau layar panggilannya sudah terlihat. */
    AsyncFunction("ring") { call: CallInfo, isVisible: Boolean ->
      if (isVisible) {
        audio.ring()
        CallNotices.hideRinging(context, call.id)
      } else {
        audio.stopRinging()
        CallNotices.ring(context, call)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopRinging") { id: String ->
      audio.stopRinging()
      CallNotices.stopRinging(context, id)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setWaiting") { isWaiting: Boolean ->
      audio.setWaiting(isWaiting)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("start") { call: CallInfo ->
      audio.start()
      CallService.keep(context, call)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setSpeaker") { isOn: Boolean ->
      audio.setSpeaker(isOn)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") { audio.stop() }.runOnQueue(Queues.MAIN)

    /** Layar panggilannya sudah tampil, jadi chat di baliknya tidak akan terlihat. */
    AsyncFunction("reveal") {
      appContext.currentActivity?.let { CallOpener.setHidden(it, false) }
    }.runOnQueue(Queues.MAIN)

    /** Meminta kunci HP-nya dibuka. Hasilnya `false` kalau dibatalkan. */
    AsyncFunction("unlock") { promise: Promise ->
      val activity = appContext.currentActivity
      if (!isLocked || activity == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        promise.resolve(!isLocked)
        return@AsyncFunction
      }
      keyguard.requestDismissKeyguard(
        activity,
        object : KeyguardManager.KeyguardDismissCallback() {
          override fun onDismissSucceeded() = promise.resolve(true)
          override fun onDismissCancelled() = promise.resolve(false)
          override fun onDismissError() = promise.resolve(false)
        }
      )
    }.runOnQueue(Queues.MAIN)

    /** Layar panggilannya ditutup. HP yang terkunci kembali ke layar kuncinya. */
    AsyncFunction("leave") {
      appContext.currentActivity?.let { CallOpener.leave(it, isLocked) }
    }.runOnQueue(Queues.MAIN)
  }
}
