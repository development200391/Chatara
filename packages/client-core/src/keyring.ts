import {
  CryptoError,
  type DeviceCrypto,
  type SealedAccount,
  type SealedDevice,
} from "@chatara/crypto";
import {
  type AddPrekeys,
  type KeyStatus,
  type LinkQr,
  PREKEY_MAX,
  type Prekey,
  type RegisterKeys,
  type SharedAccount,
} from "@chatara/shared";
import { ApiFailure, ShownError } from "./api.ts";

/** Kunci sekali pakai ditambah lagi kalau sisanya di bawah ini. */
const PREKEY_LOW = 25;

/** Kunci di perangkat ini. Yang rahasia sudah tersegel sebelum sampai di sini. */
export interface KeyStore {
  /** Menjalankan satu tugas pada satu waktu, juga di antara beberapa tab. */
  exclusive<T>(task: () => Promise<T>): Promise<T>;
  read(name: string): Promise<string | undefined>;
  /** Semuanya tersimpan, atau tidak sama sekali. */
  write(entries: Record<string, string>): Promise<void>;
}

/** Permintaan ke server tentang kunci milik sendiri. */
export interface KeyApi {
  getStatus(): Promise<KeyStatus>;
  register(keys: RegisterKeys): Promise<void>;
  addPrekeys(prekeys: AddPrekeys): Promise<void>;
}

interface AccountKeys {
  account: SealedAccount;
  accountKey: string;
}

export interface DeviceKeys {
  device: SealedDevice;
  identityKey: string;
  signingKey: string;
}

/**
 * `checking` sampai server menjawab untuk pertama kalinya. `locked` berarti akunnya sudah punya
 * kunci, tetapi perangkat ini belum mendapatkannya.
 */
export type KeyState = "checking" | "locked" | "ready";

interface KeyringOptions {
  userId: string;
  api: KeyApi;
  store: KeyStore;
  crypto: DeviceCrypto;
}

/** Kunci akun dan kunci perangkat ini. */
export function createKeyring({ userId, api, store, crypto }: KeyringOptions) {
  let state: KeyState = "checking";
  const listeners = new Set<() => void>();

  function setState(next: KeyState) {
    if (state === next) return;
    state = next;
    for (const listener of listeners) listener();
  }

  /**
   * Yang tidak bisa dibuka dianggap tidak ada. Kunci penyegelnya bisa hilang sendirian, contohnya
   * kalau data aplikasinya dipindahkan ke HP lain.
   */
  async function read<T>(name: string, open: (saved: T) => unknown): Promise<T | undefined> {
    const saved = await store.read(name);
    if (saved === undefined) return undefined;
    try {
      const value: T = JSON.parse(saved);
      open(value);
      return value;
    } catch {
      return undefined;
    }
  }
  const readAccount = () =>
    read<AccountKeys>("account", ({ account }) => crypto("recoveryCode", { account }));
  const readDevice = () =>
    read<DeviceKeys>("device", ({ device }) => crypto("markPrekeysPublished", { device }));

  const saveAccount = ({ account, accountKey }: AccountKeys) =>
    store.write({ account: JSON.stringify({ account, accountKey }) });
  const saveDevice = (device: DeviceKeys) => store.write({ device: JSON.stringify(device) });

  async function openDevice(): Promise<DeviceKeys> {
    const known = await readDevice();
    if (known) return known;
    const created = crypto("newDevice", {});
    await saveDevice(created);
    return created;
  }

  async function register({ account, accountKey }: AccountKeys, deviceId: string, isReset = false) {
    const { identityKey, signingKey } = await openDevice();
    const claim = { userId, deviceId, identityKey, signingKey };
    const { certificate } = crypto("certifyDevice", { account, ...claim });
    await api.register({ accountKey, identityKey, signingKey, certificate, isReset });
  }

  async function addPrekeys(count: number) {
    const known = await openDevice();
    const { device, prekeys, fallbackKey } = crypto("addPrekeys", {
      device: known.device,
      count,
      fallback: true,
    });
    // Disimpan sebelum dikirim, supaya kunci yang sudah dibagikan server selalu bisa dibuka.
    await saveDevice({ ...known, ...crypto("markPrekeysPublished", { device }) });
    await api.addPrekeys({ prekeys, ...(fallbackKey && { fallback: fallbackKey }) });
  }

  /** Menyamakan kunci di perangkat ini dengan catatan server. */
  async function reconcile(): Promise<KeyState> {
    let status = await api.getStatus();
    const known = await readAccount();
    if (status.accountKey !== null && status.accountKey !== known?.accountKey) return "locked";

    const own = known ?? crypto("newAccount", {});
    if (!known) await saveAccount(own);
    const { identityKey } = await openDevice();
    if (status.accountKey === null || status.identityKey !== identityKey) {
      try {
        await register(own, status.deviceId);
      } catch (error) {
        // Perangkat lain lebih dulu membuat kunci akunnya.
        if (error instanceof ApiFailure && error.code === "conflict") return "locked";
        throw error;
      }
      status = await api.getStatus();
    }
    if (status.prekeyCount < PREKEY_LOW) await addPrekeys(PREKEY_MAX - status.prekeyCount);
    return "ready";
  }

  async function settle() {
    const next = await reconcile();
    await store.write({ state: next });
    setState(next);
  }

  async function ownAccount() {
    const known = await readAccount();
    if (!known) throw new ShownError("Kunci akunmu belum ada di perangkat ini.");
    return known;
  }

  return {
    /** Keduanya dipakai `createCipher`, dari dalam `store.exclusive`. */
    ownAccount,
    openDevice,

    state: () => state,

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Keadaan dari kunjungan sebelumnya, supaya aplikasinya bisa dibuka tanpa internet. */
    async load() {
      const saved = await store.read("state");
      const isKept = saved === "locked" || (saved === "ready" && (await readAccount()));
      if (isKept && state === "checking") setState(saved);
    },

    /** Dipanggil setiap tersambung ke server. */
    sync: () => store.exclusive(settle),

    /** Membuka kunci akun dengan kode pemulihan. */
    restore: (code: string) =>
      store.exclusive(async () => {
        const restored = openRecoveryCode(crypto, code);
        const { accountKey } = await api.getStatus();
        if (accountKey !== null && accountKey !== restored.accountKey) {
          throw new ShownError("Kode ini tidak cocok dengan akunmu. Cek lagi huruf dan angkanya.");
        }
        await saveAccount(restored);
        await settle();
      }),

    /**
     * Membuat kunci akun baru. Riwayat lama tidak bisa dibuka lagi, dan perangkat lain dikeluarkan.
     */
    reset: () =>
      store.exclusive(async () => {
        const { deviceId } = await api.getStatus();
        const created = crypto("newAccount", {});
        await saveAccount(created);
        await register(created, deviceId, true);
        await settle();
      }),

    async recoveryCode(): Promise<string> {
      const { account } = await ownAccount();
      return crypto("recoveryCode", { account }).code;
    },

    /** Mengunci kunci akun untuk layar yang menampilkan QR ini. */
    async shareWith({ identityKey, prekey }: Omit<LinkQr, "code">): Promise<SharedAccount> {
      const { account } = await ownAccount();
      const own = await openDevice();
      const { device } = own;
      const { message } = crypto("shareAccount", { account, device, identityKey, prekey });
      return { identityKey: own.identityKey, message };
    },
  };
}

function openRecoveryCode(crypto: DeviceCrypto, code: string) {
  try {
    return crypto("restoreAccount", { code });
  } catch (error) {
    if (!(error instanceof CryptoError && error.code === "invalid_code")) throw error;
    throw new ShownError("Kodenya belum benar. Cek lagi huruf dan angkanya.");
  }
}

/**
 * Kunci perangkat untuk layar yang belum masuk. Kunci publiknya hanya boleh ditampilkan di QR:
 * selama server tidak mengetahuinya, server tidak bisa mengirim kunci akun palsu.
 */
export function createLinkKeys(crypto: DeviceCrypto) {
  const { device: created, identityKey, signingKey } = crypto("newDevice", {});
  const added = crypto("addPrekeys", { device: created, count: 1, fallback: false });
  const { device } = crypto("markPrekeysPublished", { device: added.device });
  const [{ key: prekey }] = added.prekeys as [Prekey];

  return {
    identityKey,
    prekey,

    /** Menyimpan kunci akun yang dikirim HP. Kalau gagal, masih ada kode pemulihan. */
    async accept(store: KeyStore, { identityKey: sender, message }: SharedAccount) {
      const { account, accountKey, ...accepted } = crypto("acceptAccount", {
        device,
        identityKey: sender,
        message,
      });
      await store.write({
        account: JSON.stringify({ account, accountKey }),
        device: JSON.stringify({ ...accepted, identityKey, signingKey }),
      });
    },
  };
}

export type Keyring = ReturnType<typeof createKeyring>;
export type LinkKeys = ReturnType<typeof createLinkKeys>;

/** Untuk aplikasi yang hanya punya satu proses. Web memakai Web Locks. */
export function createLock(): KeyStore["exclusive"] {
  let last: Promise<unknown> = Promise.resolve();
  return (task) => {
    const result = last.then(task);
    last = result.catch(() => {});
    return result;
  };
}
