use base64::{Engine, engine::general_purpose::STANDARD_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use vodozemac::{
    Curve25519PublicKey,
    megolm::{
        ExportedSessionKey, GroupSession, GroupSessionPickle, InboundGroupSession,
        InboundGroupSessionPickle, MegolmMessage, SessionConfig as GroupConfig, SessionKey,
    },
    olm::{
        Account, AccountPickle, InboundCreationResult, OlmMessage, Session, SessionConfig,
        SessionPickle,
    },
};
use zeroize::Zeroizing;

use crate::{
    account::{AccountSecret, DeviceClaim, Person, is_signed, prekey_statement, security_code},
    files::{Direction, convert},
    sealed::SealingKey,
};

const ACCOUNT: &str = "account";
const DEVICE: &str = "device";
const SESSION: &str = "session";
const GROUP: &str = "group";
const INBOUND: &str = "inbound";

/// Pesan antara dua perangkat. `type` 0 berarti pesan pembuka, yang membuat sesinya.
#[derive(Serialize, Deserialize)]
struct Envelope {
    r#type: usize,
    body: String,
}

/// Kunci sekali pakai, dengan tanda tangan perangkat yang membuatnya.
#[derive(Serialize, Deserialize)]
struct Prekey {
    key: String,
    signature: String,
}

/// Yang tersegel: `account` (kunci akun), `device` (kunci perangkat), `session`, `group`, dan
/// `inbound`.
#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Command {
    NewAccount,
    RecoveryCode {
        account: String,
    },
    RestoreAccount {
        code: Zeroizing<String>,
    },
    /// Untuk perangkat baru yang kuncinya dipindai dari QR, jadi tidak perlu tanda tangan.
    ShareAccount {
        account: String,
        device: String,
        identity_key: String,
        prekey: String,
    },
    AcceptAccount {
        device: String,
        identity_key: String,
        message: Envelope,
    },
    CertifyDevice {
        account: String,
        #[serde(flatten)]
        claim: DeviceClaim,
    },
    VerifyDevice {
        account_key: String,
        certificate: String,
        #[serde(flatten)]
        claim: DeviceClaim,
    },
    SecurityCode {
        people: [Person; 2],
    },
    /// `id` harus sama saat dibuka, jadi server tidak bisa menukar isinya.
    SealBackup {
        account: String,
        id: String,
        text: Zeroizing<String>,
    },
    OpenBackup {
        account: String,
        id: String,
        body: String,
    },
    NewDevice,
    /// Kunci sekali pakai untuk perangkat lain yang mau memulai sesi. Yang belum dilaporkan
    /// sampai ke server ikut lagi, jadi aman diulang.
    AddPrekeys {
        device: String,
        count: usize,
        fallback: bool,
    },
    MarkPrekeysPublished {
        device: String,
    },
    StartSession {
        device: String,
        identity_key: String,
        signing_key: String,
        prekey: Prekey,
    },
    AcceptSession {
        device: String,
        identity_key: String,
        message: Envelope,
    },
    Encrypt {
        session: String,
        text: String,
    },
    Decrypt {
        session: String,
        message: Envelope,
    },
    NewGroup,
    /// Kuncinya mulai dari pesan berikutnya. Yang menerimanya tidak bisa membuka pesan sebelumnya.
    ShareGroup {
        group: String,
    },
    EncryptGroup {
        group: String,
        text: String,
    },
    OpenGroup {
        key: String,
    },
    /// Untuk cadangan. Berbeda dengan `OpenGroup`, asal kuncinya tidak dibuktikan.
    ExportGroup {
        inbound: String,
    },
    ImportGroup {
        key: Zeroizing<String>,
    },
    DecryptGroup {
        inbound: String,
        body: String,
    },
    /// Hanya untuk Android, dengan alamat berkas di HP. Web memakai `web.rs`.
    SealFile {
        source: String,
        target: String,
    },
    OpenFile {
        source: String,
        target: String,
        key: Zeroizing<String>,
        digest: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    device_key: Zeroizing<String>,
    #[serde(flatten)]
    command: Command,
}

/// Gagal selalu dijawab `{"error": ...}`, tidak pernah berhenti di tengah jalan.
pub fn run(request: &str) -> String {
    let answer = match serde_json::from_str(request) {
        Ok(request) => execute(request),
        // Isi kesalahannya bisa memuat potongan kunci, jadi tidak ikut dikabarkan.
        Err(_) => Err("invalid_request"),
    };
    answer.unwrap_or_else(|error| json!({ "error": error })).to_string()
}

type Answer<T = Value> = Result<T, &'static str>;

fn execute(Request { device_key, command }: Request) -> Answer {
    let keys = SealingKey::parse(&device_key).ok_or("invalid_device_key")?;
    let account_from =
        |sealed: &str| keys.open::<AccountSecret>(ACCOUNT, sealed).ok_or("invalid_account");
    let device_from = |sealed: &str| {
        keys.open::<AccountPickle>(DEVICE, sealed).map(Account::from).ok_or("invalid_device")
    };
    let session_from = |sealed: &str| {
        keys.open::<SessionPickle>(SESSION, sealed).map(Session::from).ok_or("invalid_session")
    };
    let account_answer = |account: AccountSecret| {
        Ok(json!({
            "account": keys.seal(ACCOUNT, &account).ok_or("seal")?,
            "accountKey": account.public_key().to_base64(),
        }))
    };
    let inbound_answer = |inbound: InboundGroupSession| {
        Ok(json!({
            "id": inbound.session_id(),
            "inbound": keys.seal(INBOUND, &inbound.pickle()).ok_or("seal")?,
        }))
    };
    let seal_device = |device: &Account| keys.seal(DEVICE, &device.pickle()).ok_or("seal");
    let seal_session = |session: &Session| keys.seal(SESSION, &session.pickle()).ok_or("seal");

    match command {
        Command::NewAccount => account_answer(AccountSecret::generate().ok_or("random")?),
        Command::RecoveryCode { account } => {
            Ok(json!({ "code": account_from(&account)?.recovery_code() }))
        }
        Command::RestoreAccount { code } => {
            account_answer(AccountSecret::from_recovery_code(&code).ok_or("invalid_code")?)
        }
        Command::ShareAccount { account, device, identity_key, prekey } => {
            let code = Zeroizing::new(account_from(&account)?.recovery_code());
            let mut session = start_session(&device_from(&device)?, &identity_key, &prekey)?;
            let message = session.encrypt(&*code).map_err(|_| "not_encrypted")?;
            Ok(json!({ "message": Envelope::from(&message) }))
        }
        Command::AcceptAccount { device, identity_key, message } => {
            let mut device = device_from(&device)?;
            let created = accept_session(&mut device, &identity_key, message)?;
            let code = Zeroizing::new(text_from(created.plaintext)?);
            let account = AccountSecret::from_recovery_code(&code).ok_or("invalid_code")?;
            let mut answer = account_answer(account)?;
            answer["device"] = seal_device(&device)?.into();
            Ok(answer)
        }
        Command::CertifyDevice { account, claim } => {
            Ok(json!({ "certificate": account_from(&account)?.sign_device(&claim) }))
        }
        Command::VerifyDevice { account_key, certificate, claim } => {
            Ok(json!({ "isValid": claim.is_signed_by(&account_key, &certificate) }))
        }
        Command::SecurityCode { people } => {
            Ok(json!({ "code": security_code(&people).ok_or("invalid_key")? }))
        }
        Command::SealBackup { account, id, text } => {
            let key = account_from(&account)?.backup_key();
            Ok(json!({ "body": key.seal(&id, &*text).ok_or("seal")? }))
        }
        Command::OpenBackup { account, id, body } => {
            let key = account_from(&account)?.backup_key();
            Ok(json!({ "text": key.open::<String>(&id, &body).ok_or("undecryptable")? }))
        }
        Command::NewDevice => {
            let device = Account::new();
            Ok(json!({
                "device": seal_device(&device)?,
                "identityKey": device.curve25519_key().to_base64(),
                "signingKey": device.ed25519_key().to_base64(),
            }))
        }
        Command::AddPrekeys { device, count, fallback } => {
            let mut device = device_from(&device)?;
            let missing = count.saturating_sub(device.one_time_keys().len());
            device.generate_one_time_keys(missing.min(device.max_number_of_one_time_keys()));
            if fallback {
                device.generate_fallback_key();
            }
            let list = |keys: std::collections::HashMap<_, Curve25519PublicKey>| {
                let sign = |key: Curve25519PublicKey| {
                    let key = key.to_base64();
                    let signature = device.sign(prekey_statement(&key)).to_base64();
                    Prekey { key, signature }
                };
                keys.into_values().map(sign).collect::<Vec<_>>()
            };
            Ok(json!({
                "prekeys": list(device.one_time_keys()),
                "fallbackKey": list(device.fallback_key()).pop(),
                "device": seal_device(&device)?,
            }))
        }
        Command::MarkPrekeysPublished { device } => {
            let mut device = device_from(&device)?;
            device.mark_keys_as_published();
            Ok(json!({ "device": seal_device(&device)? }))
        }
        Command::StartSession { device, identity_key, signing_key, prekey } => {
            if !is_signed(&signing_key, &prekey_statement(&prekey.key), &prekey.signature) {
                return Err("invalid_signature");
            }
            let session = start_session(&device_from(&device)?, &identity_key, &prekey.key)?;
            Ok(json!({ "session": seal_session(&session)? }))
        }
        Command::AcceptSession { device, identity_key, message } => {
            let mut device = device_from(&device)?;
            let created = accept_session(&mut device, &identity_key, message)?;
            Ok(json!({
                "device": seal_device(&device)?,
                "session": seal_session(&created.session)?,
                "text": text_from(created.plaintext)?,
            }))
        }
        Command::Encrypt { session, text } => {
            let mut session = session_from(&session)?;
            let message = session.encrypt(text).map_err(|_| "not_encrypted")?;
            Ok(json!({
                "session": seal_session(&session)?,
                "message": Envelope::from(&message),
            }))
        }
        Command::Decrypt { session, message } => {
            let mut session = session_from(&session)?;
            let text = session.decrypt(&message.parse()?).map_err(|_| "undecryptable")?;
            Ok(json!({ "session": seal_session(&session)?, "text": text_from(text)? }))
        }
        Command::NewGroup => {
            let group = GroupSession::new(GroupConfig::version_1());
            Ok(json!({
                "id": group.session_id(),
                "key": group.session_key().to_base64(),
                "group": keys.seal(GROUP, &group.pickle()).ok_or("seal")?,
            }))
        }
        Command::ShareGroup { group } => {
            let pickle = keys.open::<GroupSessionPickle>(GROUP, &group).ok_or("invalid_group")?;
            Ok(json!({ "key": GroupSession::from(pickle).session_key().to_base64() }))
        }
        Command::EncryptGroup { group, text } => {
            let pickle = keys.open::<GroupSessionPickle>(GROUP, &group).ok_or("invalid_group")?;
            let mut group = GroupSession::from(pickle);
            let body = group.encrypt(text).to_base64();
            Ok(json!({ "group": keys.seal(GROUP, &group.pickle()).ok_or("seal")?, "body": body }))
        }
        Command::OpenGroup { key } => {
            let key = SessionKey::from_base64(&Zeroizing::new(key)).map_err(|_| "invalid_key")?;
            inbound_answer(InboundGroupSession::new(&key, GroupConfig::version_1()))
        }
        Command::ExportGroup { inbound } => {
            let pickle =
                keys.open::<InboundGroupSessionPickle>(INBOUND, &inbound).ok_or("invalid_group")?;
            let key = InboundGroupSession::from(pickle).export_at_first_known_index();
            Ok(json!({ "key": key.to_base64() }))
        }
        Command::ImportGroup { key } => {
            let key = ExportedSessionKey::from_base64(&key).map_err(|_| "invalid_key")?;
            inbound_answer(InboundGroupSession::import(&key, GroupConfig::version_1()))
        }
        Command::DecryptGroup { inbound, body } => {
            let pickle =
                keys.open::<InboundGroupSessionPickle>(INBOUND, &inbound).ok_or("invalid_group")?;
            let message = MegolmMessage::from_base64(&body).map_err(|_| "invalid_message")?;
            let opened =
                InboundGroupSession::from(pickle).decrypt(&message).map_err(|_| "undecryptable")?;
            Ok(json!({ "text": text_from(opened.plaintext)?, "index": opened.message_index }))
        }
        Command::SealFile { source, target } => {
            let mut key = Zeroizing::new([0; 32]);
            getrandom::fill(key.as_mut()).map_err(|_| "random")?;
            let digest = convert(&source, &target, &key, Direction::Seal).ok_or("file")?;
            Ok(json!({
                "key": STANDARD_NO_PAD.encode(key.as_ref()),
                "digest": STANDARD_NO_PAD.encode(digest),
            }))
        }
        Command::OpenFile { source, target, key, digest } => {
            let found = convert(&source, &target, &*decode_key(&key)?, Direction::Open);
            if found.is_none_or(|found| STANDARD_NO_PAD.encode(found) != digest) {
                // Yang tidak asli tidak boleh tertinggal di perangkat.
                let _ = std::fs::remove_file(target);
                return Err("undecryptable");
            }
            Ok(json!({}))
        }
    }
}

fn decode_key(text: &str) -> Answer<Zeroizing<[u8; 32]>> {
    let bytes = Zeroizing::new(STANDARD_NO_PAD.decode(text).map_err(|_| "invalid_key")?);
    bytes.as_slice().try_into().map(Zeroizing::new).map_err(|_| "invalid_key")
}

fn start_session(device: &Account, identity_key: &str, prekey: &str) -> Answer<Session> {
    let (identity_key, prekey) = (public_key(identity_key)?, public_key(prekey)?);
    device
        .create_outbound_session(SessionConfig::version_1(), identity_key, prekey)
        .map_err(|_| "invalid_key")
}

fn accept_session(
    device: &mut Account,
    identity_key: &str,
    message: Envelope,
) -> Answer<InboundCreationResult> {
    let OlmMessage::PreKey(message) = message.parse()? else {
        return Err("not_an_opening_message");
    };
    device
        .create_inbound_session(SessionConfig::version_1(), public_key(identity_key)?, &message)
        .map_err(|_| "undecryptable")
}

fn public_key(text: &str) -> Answer<Curve25519PublicKey> {
    Curve25519PublicKey::from_base64(text).map_err(|_| "invalid_key")
}

fn text_from(bytes: Vec<u8>) -> Answer<String> {
    String::from_utf8(bytes).map_err(|_| "invalid_message")
}

impl Envelope {
    fn parse(self) -> Answer<OlmMessage> {
        vodozemac::base64_decode(self.body)
            .ok()
            .and_then(|body| OlmMessage::from_parts(self.r#type, &body).ok())
            .ok_or("invalid_message")
    }
}

impl From<&OlmMessage> for Envelope {
    fn from(message: &OlmMessage) -> Self {
        let (r#type, body) = message.to_parts();
        Self { r#type, body: vodozemac::base64_encode(body) }
    }
}
