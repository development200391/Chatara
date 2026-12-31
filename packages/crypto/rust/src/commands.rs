use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use vodozemac::{
    Curve25519PublicKey, Ed25519PublicKey, Ed25519Signature,
    megolm::{
        GroupSession, GroupSessionPickle, InboundGroupSession, InboundGroupSessionPickle,
        MegolmMessage, SessionConfig as GroupConfig, SessionKey,
    },
    olm::{Account, AccountPickle, OlmMessage, Session, SessionConfig, SessionPickle},
};
use zeroize::Zeroizing;

use crate::sealed::DeviceKey;

const ACCOUNT: &str = "account";
const SESSION: &str = "session";
const GROUP: &str = "group";
const INBOUND: &str = "inbound";

/// Pesan antara dua perangkat. `type` 0 berarti pesan pembuka, yang membuat sesinya.
#[derive(Serialize, Deserialize)]
struct Envelope {
    r#type: usize,
    body: String,
}

/// Yang tersegel: `account`, `session`, `group`, dan `inbound`.
#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Command {
    NewAccount,
    /// Kunci sekali pakai untuk perangkat lain yang mau memulai sesi. Yang belum dilaporkan
    /// sampai ke server ikut lagi, jadi aman diulang.
    AddPrekeys {
        account: String,
        count: usize,
        fallback: bool,
    },
    MarkPrekeysPublished {
        account: String,
    },
    Sign {
        account: String,
        message: String,
    },
    Verify {
        signing_key: String,
        message: String,
        signature: String,
    },
    StartSession {
        account: String,
        identity_key: String,
        prekey: String,
    },
    AcceptSession {
        account: String,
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
    EncryptGroup {
        group: String,
        text: String,
    },
    OpenGroup {
        key: String,
    },
    DecryptGroup {
        inbound: String,
        body: String,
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
    let keys = DeviceKey::parse(&device_key).ok_or("invalid_device_key")?;
    let account_from = |sealed: &str| {
        keys.open::<AccountPickle>(ACCOUNT, sealed).map(Account::from).ok_or("invalid_account")
    };
    let session_from = |sealed: &str| {
        keys.open::<SessionPickle>(SESSION, sealed).map(Session::from).ok_or("invalid_session")
    };
    let seal_account = |account: &Account| keys.seal(ACCOUNT, &account.pickle()).ok_or("seal");
    let seal_session = |session: &Session| keys.seal(SESSION, &session.pickle()).ok_or("seal");

    match command {
        Command::NewAccount => {
            let account = Account::new();
            Ok(json!({
                "account": seal_account(&account)?,
                "identityKey": account.curve25519_key().to_base64(),
                "signingKey": account.ed25519_key().to_base64(),
            }))
        }
        Command::AddPrekeys { account, count, fallback } => {
            let mut account = account_from(&account)?;
            let missing = count.saturating_sub(account.one_time_keys().len());
            account.generate_one_time_keys(missing.min(account.max_number_of_one_time_keys()));
            if fallback {
                account.generate_fallback_key();
            }
            let list = |keys: std::collections::HashMap<_, Curve25519PublicKey>| {
                keys.into_values().map(|key| key.to_base64()).collect::<Vec<_>>()
            };
            Ok(json!({
                "prekeys": list(account.one_time_keys()),
                "fallbackKey": list(account.fallback_key()).pop(),
                "account": seal_account(&account)?,
            }))
        }
        Command::MarkPrekeysPublished { account } => {
            let mut account = account_from(&account)?;
            account.mark_keys_as_published();
            Ok(json!({ "account": seal_account(&account)? }))
        }
        Command::Sign { account, message } => {
            Ok(json!({ "signature": account_from(&account)?.sign(message).to_base64() }))
        }
        Command::Verify { signing_key, message, signature } => {
            let is_valid = Ed25519PublicKey::from_base64(&signing_key)
                .ok()
                .zip(Ed25519Signature::from_base64(&signature).ok())
                .is_some_and(|(key, signature)| key.verify(message.as_bytes(), &signature).is_ok());
            Ok(json!({ "isValid": is_valid }))
        }
        Command::StartSession { account, identity_key, prekey } => {
            let session = account_from(&account)?
                .create_outbound_session(
                    SessionConfig::version_1(),
                    public_key(&identity_key)?,
                    public_key(&prekey)?,
                )
                .map_err(|_| "invalid_key")?;
            Ok(json!({ "session": seal_session(&session)? }))
        }
        Command::AcceptSession { account, identity_key, message } => {
            let mut account = account_from(&account)?;
            let OlmMessage::PreKey(message) = message.parse()? else {
                return Err("not_an_opening_message");
            };
            let created = account
                .create_inbound_session(
                    SessionConfig::version_1(),
                    public_key(&identity_key)?,
                    &message,
                )
                .map_err(|_| "undecryptable")?;
            Ok(json!({
                "account": seal_account(&account)?,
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
        Command::EncryptGroup { group, text } => {
            let pickle = keys.open::<GroupSessionPickle>(GROUP, &group).ok_or("invalid_group")?;
            let mut group = GroupSession::from(pickle);
            let body = group.encrypt(text).to_base64();
            Ok(json!({ "group": keys.seal(GROUP, &group.pickle()).ok_or("seal")?, "body": body }))
        }
        Command::OpenGroup { key } => {
            let key = SessionKey::from_base64(&Zeroizing::new(key)).map_err(|_| "invalid_key")?;
            let inbound = InboundGroupSession::new(&key, GroupConfig::version_1());
            Ok(json!({
                "id": inbound.session_id(),
                "inbound": keys.seal(INBOUND, &inbound.pickle()).ok_or("seal")?,
            }))
        }
        Command::DecryptGroup { inbound, body } => {
            let pickle =
                keys.open::<InboundGroupSessionPickle>(INBOUND, &inbound).ok_or("invalid_group")?;
            let message = MegolmMessage::from_base64(&body).map_err(|_| "invalid_message")?;
            let opened =
                InboundGroupSession::from(pickle).decrypt(&message).map_err(|_| "undecryptable")?;
            Ok(json!({ "text": text_from(opened.plaintext)?, "index": opened.message_index }))
        }
    }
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
