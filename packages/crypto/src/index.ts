/** Pustaka Rust di `rust/`: WebAssembly di web dan desktop, kode asli di Android. */
export type RunCrypto = (request: string) => string;

/** Pesan antara dua perangkat. `type` 0 berarti pesan pembuka, yang membuat sesinya. */
export type Envelope = { type: 0 | 1; body: string };
/** Kunci sekali pakai, dengan tanda tangan perangkat yang membuatnya. */
export type Prekey = { key: string; signature: string };

/** Kunci yang sudah tersegel dengan kunci perangkat, jadi aman ditaruh di penyimpanan biasa. */
type Sealed<Kind extends string> = string & { readonly sealed: Kind };
/** Kunci akun, sama di semua perangkat milik satu orang. */
export type SealedAccount = Sealed<"account">;
/** Kunci milik perangkat ini saja. */
export type SealedDevice = Sealed<"device">;
/** Sesi dengan satu perangkat lain. */
export type SealedSession = Sealed<"session">;
/** Kunci percakapan milik sendiri, untuk mengunci pesan. */
export type SealedGroup = Sealed<"group">;
/** Kunci percakapan milik satu perangkat pengirim, untuk membuka pesannya. */
export type SealedInbound = Sealed<"inbound">;

/** Bahwa kunci-kunci ini milik perangkat ini, dan perangkat ini milik orang ini. */
export type DeviceClaim = {
  userId: string;
  deviceId: string;
  identityKey: string;
  signingKey: string;
};

type AccountAnswer = { account: SealedAccount; accountKey: string };
/** Pesan sebelum nomor `firstIndex` tidak bisa dibuka. */
type InboundAnswer = { inbound: SealedInbound; id: string; firstIndex: number };
type Commands = {
  newAccount: [object, AccountAnswer];
  recoveryCode: [{ account: SealedAccount }, { code: string }];
  restoreAccount: [{ code: string }, AccountAnswer];
  shareAccount: [
    { account: SealedAccount; device: SealedDevice; identityKey: string; prekey: string },
    { message: Envelope },
  ];
  acceptAccount: [
    { device: SealedDevice; identityKey: string; message: Envelope },
    AccountAnswer & { device: SealedDevice },
  ];
  certifyDevice: [DeviceClaim & { account: SealedAccount }, { certificate: string }];
  verifyDevice: [DeviceClaim & { accountKey: string; certificate: string }, { isValid: boolean }];
  securityCode: [
    {
      people: [{ userId: string; accountKey: string }, { userId: string; accountKey: string }];
    },
    { code: string },
  ];
  sealBackup: [{ account: SealedAccount; id: string; text: string }, { body: string }];
  openBackup: [{ account: SealedAccount; id: string; body: string }, { text: string }];

  newDevice: [object, { device: SealedDevice; identityKey: string; signingKey: string }];
  addPrekeys: [
    { device: SealedDevice; count: number; fallback: boolean },
    { device: SealedDevice; prekeys: Prekey[]; fallbackKey: Prekey | null },
  ];
  markPrekeysPublished: [{ device: SealedDevice }, { device: SealedDevice }];
  startSession: [
    { device: SealedDevice; identityKey: string; signingKey: string; prekey: Prekey },
    { session: SealedSession },
  ];
  acceptSession: [
    { device: SealedDevice; identityKey: string; message: Envelope },
    { device: SealedDevice; session: SealedSession; text: string },
  ];
  encrypt: [
    { session: SealedSession; text: string },
    { session: SealedSession; message: Envelope },
  ];
  decrypt: [
    { session: SealedSession; message: Envelope },
    { session: SealedSession; text: string },
  ];

  newGroup: [object, InboundAnswer & { group: SealedGroup }];
  encryptGroup: [{ group: SealedGroup; text: string }, { group: SealedGroup; body: string }];
  /** Untuk membuka pesan nomor `from` dan seterusnya. Tanpa itu, semua yang bisa dibuka. */
  exportGroup: [{ inbound: SealedInbound; from?: number }, { key: string }];
  importGroup: [{ key: string }, InboundAnswer];
  decryptGroup: [{ inbound: SealedInbound; body: string }, { text: string; index: number }];

  /** Hanya di Android, dengan alamat berkas di HP. Web memakai `FileCrypto`. */
  sealFile: [{ source: string; target: string; key: string }, { digest: string }];
  openFile: [{ source: string; target: string } & FileSecret, object];
};

/** Yang dibutuhkan untuk membuka satu file: kuncinya, dan sidik jari isi yang terkunci. */
export type FileSecret = { key: string; digest: string };

export class CryptoError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Enkripsi gagal: ${code}`);
    this.name = "CryptoError";
    this.code = code;
  }
}

export type CommandName = keyof Commands;
export type CommandInput<Name extends CommandName> = Commands[Name][0];
export type CommandAnswer<Name extends CommandName> = Commands[Name][1];
export type DeviceCrypto = <Name extends CommandName>(
  name: Name,
  input: CommandInput<Name>,
) => CommandAnswer<Name>;

/** Base64 tanpa "=", bentuk semua kunci di sini. */
export const toBase64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/=+$/, "");

/** Emoji yang terpotong separuh ditolak Rust, jadi diganti tanda "�", seperti di TextEncoder. */
const wellFormed = (_key: string, value: unknown) =>
  typeof value === "string" ? value.replace(/\p{Surrogate}/gu, "\uFFFD") : value;

export const toRequest = (deviceKey: string, name: CommandName, input: object) =>
  JSON.stringify({ ...input, do: name, deviceKey }, wellFormed);

export function readAnswer<Name extends CommandName>(answer: string): CommandAnswer<Name> {
  const parsed = JSON.parse(answer);
  if (typeof parsed.error === "string") throw new CryptoError(parsed.error);
  return parsed;
}

/**
 * `deviceKey` 32 byte acak dalam base64 tanpa "=". Setiap jawaban yang membawa `device`,
 * `session`, atau `group` menggantikan yang lama, jadi simpan dulu sebelum hasilnya dikirim.
 */
export const createCrypto =
  (run: RunCrypto, deviceKey: string): DeviceCrypto =>
  (name, input) =>
    readAnswer(run(toRequest(deviceKey, name, input)));

type FileCommand = "sealFile" | "openFile";

/** Untuk file di HP, yang bisa besar. Dikerjakan di luar thread tampilan. */
export const createFileCrypto =
  (run: (request: string) => Promise<string>, deviceKey: string) =>
  async <Name extends FileCommand>(name: Name, input: CommandInput<Name>) =>
    readAnswer<Name>(await run(toRequest(deviceKey, name, input)));

export type FileCrypto = ReturnType<typeof createFileCrypto>;
