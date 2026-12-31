package id.chatara.crypto

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Penghubung ke pustaka Rust di `packages/crypto`. */
class CryptoModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ChataraCrypto")

    Function("run") { request: String -> run(request) }

    // Untuk file, yang bisa besar. Expo menjalankannya di luar thread JavaScript.
    AsyncFunction("runAsync") { request: String -> run(request) }
  }

  /** Namanya dipakai di `android.rs`. */
  private external fun run(request: String): String

  private companion object {
    init {
      System.loadLibrary("chatara_crypto")
    }
  }
}
