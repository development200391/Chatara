//! Kunci akun: satu rahasia yang dipegang semua perangkat milik seseorang. Yang lain diturunkan
//! dari sini, jadi menulis ulang rahasianya sudah cukup untuk memulihkan semuanya.

use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256, Sha512};
use vodozemac::{Ed25519PublicKey, Ed25519SecretKey, Ed25519Signature};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::sealed::SealingKey;

/// 160 bit, pas menjadi 32 huruf dan angka.
const SECRET_SIZE: usize = 20;
/// Base32 Crockford, tanpa I, L, O, dan U yang mudah tertukar.
const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/// Sama dengan Signal, supaya mencari kunci palsu yang angkanya mirip jauh lebih lambat.
const CODE_ROUNDS: usize = 5200;

#[derive(Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct AccountSecret([u8; SECRET_SIZE]);

impl AccountSecret {
    pub fn generate() -> Option<Self> {
        let mut secret = [0; SECRET_SIZE];
        getrandom::fill(&mut secret).ok()?;
        Some(Self(secret))
    }

    /// Kode pemulihan, delapan kelompok berisi empat huruf.
    pub fn recovery_code(&self) -> String {
        let letters = self.0.chunks(5).flat_map(|bytes| {
            let bits = bytes.iter().fold(0_u64, |bits, byte| bits << 8 | u64::from(*byte));
            (0..8).rev().map(move |at| LETTERS[(bits >> (at * 5) & 31) as usize] as char)
        });
        let letters: Vec<char> = letters.collect();
        letters.chunks(4).map(String::from_iter).collect::<Vec<_>>().join("-")
    }

    /// Huruf kecil, spasi, baris baru, dan tanda hubung tidak berpengaruh.
    pub fn from_recovery_code(code: &str) -> Option<Self> {
        let values =
            code.chars().filter(|letter| !letter.is_whitespace() && *letter != '-').map(|letter| {
                let letter = match letter.to_ascii_uppercase() {
                    'O' => '0',
                    'I' | 'L' => '1',
                    other => other,
                };
                LETTERS.iter().position(|each| *each as char == letter)
            });
        let values = Zeroizing::new(values.collect::<Option<Vec<usize>>>()?);
        if values.len() != SECRET_SIZE / 5 * 8 {
            return None;
        }
        let mut secret = [0; SECRET_SIZE];
        for (bytes, values) in secret.chunks_mut(5).zip(values.chunks(8)) {
            let bits = values.iter().fold(0_u64, |bits, value| bits << 5 | *value as u64);
            bytes.copy_from_slice(&bits.to_be_bytes()[3..]);
        }
        Some(Self(secret))
    }

    pub fn public_key(&self) -> Ed25519PublicKey {
        self.signing_key().public_key()
    }

    pub fn sign_device(&self, device: &DeviceClaim) -> String {
        self.signing_key().sign(device.statement().as_bytes()).to_base64()
    }

    /// Untuk kunci percakapan yang dititipkan di server.
    pub fn backup_key(&self) -> SealingKey {
        SealingKey::new(&self.derive("chatara backup v1"))
    }

    fn signing_key(&self) -> Ed25519SecretKey {
        Ed25519SecretKey::from_slice(&self.derive("chatara account v1"))
    }

    fn derive(&self, purpose: &str) -> Zeroizing<[u8; 32]> {
        let mut key = Zeroizing::new([0; 32]);
        Hkdf::<Sha256>::new(None, &self.0)
            .expand(purpose.as_bytes(), key.as_mut())
            .expect("32 byte selalu cukup pendek untuk HKDF");
        key
    }
}

/// Pernyataan bahwa kunci-kunci ini milik perangkat ini, dan perangkat ini milik orang ini.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceClaim {
    user_id: String,
    device_id: String,
    identity_key: String,
    signing_key: String,
}

impl DeviceClaim {
    pub fn is_signed_by(&self, account_key: &str, certificate: &str) -> bool {
        is_signed(account_key, &self.statement(), certificate)
    }

    fn statement(&self) -> String {
        let Self { user_id, device_id, identity_key, signing_key } = self;
        json!(["chatara device v1", user_id, device_id, identity_key, signing_key]).to_string()
    }
}

/// Yang ditandatangani perangkat untuk setiap kunci sekali pakainya.
pub fn prekey_statement(prekey: &str) -> String {
    json!(["chatara prekey v1", prekey]).to_string()
}

pub fn is_signed(signing_key: &str, message: &str, signature: &str) -> bool {
    Ed25519PublicKey::from_base64(signing_key)
        .ok()
        .zip(Ed25519Signature::from_base64(signature).ok())
        .is_some_and(|(key, signature)| key.verify(message.as_bytes(), &signature).is_ok())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    user_id: String,
    account_key: String,
}

/// 60 angka untuk dicocokkan dua orang. Hasilnya sama di kedua sisi.
pub fn security_code(people: &[Person; 2]) -> Option<String> {
    let mut halves = [half_code(&people[0])?, half_code(&people[1])?];
    halves.sort();
    Some(halves.concat())
}

fn half_code(Person { user_id, account_key }: &Person) -> Option<String> {
    let key = Ed25519PublicKey::from_base64(account_key).ok()?;
    let start = json!(["chatara code v1", user_id, key.to_base64()]).to_string();
    let hash = (0..CODE_ROUNDS).fold(Sha512::digest(start), |hash, _| {
        Sha512::new().chain_update(hash).chain_update(key.as_bytes()).finalize()
    });
    let groups = hash.chunks(5).take(6).map(|bytes| {
        let number = bytes.iter().fold(0_u64, |number, byte| number << 8 | u64::from(*byte));
        format!("{:05}", number % 100_000)
    });
    Some(groups.collect())
}
