/** Pustaka Rust di `rust/`: WebAssembly di web dan desktop, kode asli di Android. */
export type RunCrypto = (request: string) => string;

/** Pesan antara dua perangkat. `type` 0 berarti pesan pembuka, yang membuat sesinya. */
export type Envelope = { type: number; body: string };

/** Kunci yang sudah tersegel dengan kunci perangkat, jadi aman ditaruh di penyimpanan biasa. */
type Sealed<Kind extends string> = string & { readonly sealed: Kind };
export type SealedAccount = Sealed<"account">;
export type SealedSession = Sealed<"session">;
export type SealedGroup = Sealed<"group">;
export type SealedInbound = Sealed<"inbound">;

type Commands = {
  newAccount: [object, { account: SealedAccount; identityKey: string; signingKey: string }];
  addPrekeys: [
    { account: SealedAccount; count: number; fallback: boolean },
    { account: SealedAccount; prekeys: string[]; fallbackKey: string | null },
  ];
  markPrekeysPublished: [{ account: SealedAccount }, { account: SealedAccount }];
  sign: [{ account: SealedAccount; message: string }, { signature: string }];
  verify: [{ signingKey: string; message: string; signature: string }, { isValid: boolean }];
  startSession: [
    { account: SealedAccount; identityKey: string; prekey: string },
    { session: SealedSession },
  ];
  acceptSession: [
    { account: SealedAccount; identityKey: string; message: Envelope },
    { account: SealedAccount; session: SealedSession; text: string },
  ];
  encrypt: [
    { session: SealedSession; text: string },
    { session: SealedSession; message: Envelope },
  ];
  decrypt: [
    { session: SealedSession; message: Envelope },
    { session: SealedSession; text: string },
  ];
  newGroup: [object, { group: SealedGroup; id: string; key: string }];
  encryptGroup: [{ group: SealedGroup; text: string }, { group: SealedGroup; body: string }];
  openGroup: [{ key: string }, { inbound: SealedInbound; id: string }];
  decryptGroup: [{ inbound: SealedInbound; body: string }, { text: string; index: number }];
};

export class CryptoError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Enkripsi gagal: ${code}`);
    this.name = "CryptoError";
    this.code = code;
  }
}

export type DeviceCrypto = <Name extends keyof Commands>(
  name: Name,
  input: Commands[Name][0],
) => Commands[Name][1];

/** Emoji yang terpotong separuh ditolak Rust, jadi diganti tanda "�", seperti di TextEncoder. */
const wellFormed = (_key: string, value: unknown) =>
  typeof value === "string" ? value.replace(/\p{Surrogate}/gu, "\uFFFD") : value;

/**
 * `deviceKey` 32 byte acak dalam base64 tanpa "=". Setiap jawaban yang membawa `account`,
 * `session`, atau `group` menggantikan yang lama, jadi simpan dulu sebelum hasilnya dikirim.
 */
export function createCrypto(run: RunCrypto, deviceKey: string): DeviceCrypto {
  return (name, input) => {
    const answer = JSON.parse(run(JSON.stringify({ ...input, do: name, deviceKey }, wellFormed)));
    if (typeof answer.error === "string") throw new CryptoError(answer.error);
    return answer;
  };
}
