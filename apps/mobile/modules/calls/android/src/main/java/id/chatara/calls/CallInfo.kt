package id.chatara.calls

import android.content.Intent
import android.os.Bundle
import androidx.core.os.bundleOf
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** Satu panggilan, seperti yang ditampilkan di notifikasi. */
data class CallInfo(
  @Field val id: String = "",
  @Field val conversationId: String = "",
  /** Nama lawan bicara. */
  @Field val title: String = "",
  /** `voice` atau `video`. */
  @Field val kind: String = "voice"
) : Record {
  fun toBundle(): Bundle =
    bundleOf("id" to id, "conversationId" to conversationId, "title" to title, "kind" to kind)

  fun putInto(intent: Intent): Intent = intent.putExtra(EXTRA, toBundle())

  companion object {
    private const val EXTRA = "id.chatara.calls.CALL"

    fun from(intent: Intent?): CallInfo? {
      val data = intent?.getBundleExtra(EXTRA) ?: return null
      return from { key -> data.getString(key) }
    }

    fun from(read: (String) -> String?): CallInfo? {
      return CallInfo(
        id = read("id") ?: return null,
        conversationId = read("conversationId") ?: return null,
        title = read("title") ?: return null,
        kind = read("kind") ?: return null
      )
    }
  }
}
