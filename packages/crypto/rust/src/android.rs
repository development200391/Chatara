//! Penghubung ke Kotlin, untuk `id.chatara.crypto.CryptoModule`.

use jni::{
    EnvUnowned,
    errors::{Error, ThrowRuntimeExAndDefault},
    objects::{JObject, JString},
};
use zeroize::Zeroizing;

#[unsafe(no_mangle)]
extern "system" fn Java_id_chatara_crypto_CryptoModule_run<'caller>(
    mut env: EnvUnowned<'caller>,
    _this: JObject<'caller>,
    request: JString<'caller>,
) -> JString<'caller> {
    env.with_env(|env| -> Result<_, Error> {
        let request = Zeroizing::new(request.try_to_string(env)?);
        JString::from_str(env, crate::run(&request))
    })
    .resolve::<ThrowRuntimeExAndDefault>()
}
