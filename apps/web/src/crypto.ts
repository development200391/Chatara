import { createCrypto, type DeviceCrypto } from "@chatara/crypto";
import wasmUrl from "@chatara/crypto/crypto.wasm?url";
import { loadCrypto, type WebCrypto } from "@chatara/crypto/web";
import { useEffect, useState } from "react";
import { desktop } from "./desktop.ts";
import { openDeviceKey } from "./deviceKey.ts";
import { deleteStores } from "./store.ts";

export interface OpenedCrypto {
  device: DeviceCrypto;
  files: Pick<WebCrypto, "sealFile" | "openFile">;
}

let opened: Promise<OpenedCrypto> | undefined;
let clearing: Promise<unknown> = Promise.resolve();

async function open(): Promise<OpenedCrypto> {
  await clearing;
  const wasm = await (await fetch(wasmUrl)).arrayBuffer();
  const { run, ...files } = await loadCrypto(wasm);
  return { device: createCrypto(run, await openDeviceKey()), files };
}

/** Enkripsi dengan kunci perangkat ini. Kuncinya dibuat kalau belum ada. */
export function openCrypto(): Promise<OpenedCrypto> {
  opened ??= open().catch((error) => {
    opened = undefined;
    throw error;
  });
  return opened;
}

/** Dipanggil saat keluar, supaya chat dan kuncinya tidak tertinggal di perangkat ini. */
export function clearDevice() {
  opened = undefined;
  // Login berikutnya menunggu ini, supaya kunci yang baru dibuat tidak ikut terhapus.
  clearing = Promise.allSettled([deleteStores(), desktop?.writeDeviceKey(null)]);
}

/** `undefined` selama masih disiapkan, `null` kalau tidak bisa jalan di sini. */
export function useCrypto() {
  const [crypto, setCrypto] = useState<OpenedCrypto | null>();
  useEffect(() => {
    openCrypto().then(setCrypto, () => setCrypto(null));
  }, []);
  return crypto;
}
