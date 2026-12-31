//! Kunci di luar pustaka ini selalu dalam keadaan tersegel, memakai kunci milik perangkatnya.

use base64::{Engine, engine::general_purpose::STANDARD_NO_PAD};
use chacha20poly1305::{
    XChaCha20Poly1305, XNonce,
    aead::{Aead, Generate, KeyInit, Payload},
};
use serde::{Serialize, de::DeserializeOwned};
use zeroize::Zeroizing;

const NONCE_SIZE: usize = 24;

pub struct SealingKey(XChaCha20Poly1305);

impl SealingKey {
    pub fn new(key: &[u8; 32]) -> Self {
        Self(XChaCha20Poly1305::new(key.into()))
    }

    pub fn parse(text: &str) -> Option<Self> {
        let bytes = Zeroizing::new(STANDARD_NO_PAD.decode(text).ok()?);
        XChaCha20Poly1305::new_from_slice(&bytes).ok().map(Self)
    }

    /// `kind` ikut disegel, jadi satu jenis kunci tidak bisa ditukar dengan jenis lain.
    pub fn seal(&self, kind: &str, value: &impl Serialize) -> Option<String> {
        let plain = Zeroizing::new(serde_json::to_vec(value).ok()?);
        let nonce = XNonce::generate();
        let payload = Payload { msg: &plain, aad: kind.as_bytes() };
        let mut sealed = nonce.to_vec();
        sealed.extend(self.0.encrypt(&nonce, payload).ok()?);
        Some(STANDARD_NO_PAD.encode(sealed))
    }

    pub fn open<T: DeserializeOwned>(&self, kind: &str, sealed: &str) -> Option<T> {
        let sealed = STANDARD_NO_PAD.decode(sealed).ok()?;
        let (nonce, body) = sealed.split_at_checked(NONCE_SIZE)?;
        let payload = Payload { msg: body, aad: kind.as_bytes() };
        let plain = self.0.decrypt(nonce.try_into().ok()?, payload).ok()?;
        serde_json::from_slice(&Zeroizing::new(plain)).ok()
    }
}
