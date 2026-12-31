import {
  createCrypto,
  createFileCrypto,
  type DeviceCrypto,
  type FileCrypto,
  type RunCrypto,
  toBase64,
} from "@chatara/crypto";
import { requireNativeModule } from "expo";
import { getRandomBytes } from "expo-crypto";
import { deviceKey } from "./storage.ts";

const native = requireNativeModule<{
  run: RunCrypto;
  runAsync(request: string): Promise<string>;
}>("ChataraCrypto");

export interface OpenedCrypto {
  device: DeviceCrypto;
  files: FileCrypto;
}

let opened: Promise<OpenedCrypto> | undefined;
let clearing: Promise<unknown> = Promise.resolve();

async function open(): Promise<OpenedCrypto> {
  await clearing;
  // Yang tidak bisa dibaca dianggap hilang. Kunci akunnya lalu diminta lagi.
  let key = await deviceKey.read().catch(() => null);
  if (!key) {
    key = toBase64(getRandomBytes(32));
    await deviceKey.write(key);
  }
  return {
    device: createCrypto((request) => native.run(request), key),
    files: createFileCrypto((request) => native.runAsync(request), key),
  };
}

/** Enkripsi dengan kunci perangkat ini. Kuncinya dibuat kalau belum ada. */
export function openCrypto(): Promise<OpenedCrypto> {
  opened ??= open().catch((error) => {
    opened = undefined;
    throw error;
  });
  return opened;
}

/** Dipanggil saat keluar. Login berikutnya menunggu ini, supaya kunci barunya tidak terhapus. */
export function forgetDeviceKey() {
  opened = undefined;
  clearing = deviceKey.write(null).catch(() => {});
}
