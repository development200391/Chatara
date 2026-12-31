package id.chatara.calls

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/** Kabar panggilan ditangani di sini. Yang lain diteruskan ke expo-notifications. */
class CallMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = remoteMessage.data
    val state = data["callState"]
    val id = data["callId"]
    if (id != null && state == "ringing") {
      if (CallNotices.isHandled(id)) return
      CallInfo.from { key -> data[names[key]] }?.let { CallNotices.ring(this, it) }
      return
    }
    if (id != null) CallNotices.stopRinging(this, id)
    // Yang tak terjawab tampil seperti notifikasi pesan.
    if (state != "over") super.onMessageReceived(remoteMessage)
  }

  private companion object {
    /** Nama di `CallInfo`, dan namanya di kiriman server. */
    val names = mapOf(
      "id" to "callId",
      "conversationId" to "conversationId",
      "title" to "title",
      "kind" to "callKind"
    )
  }
}
