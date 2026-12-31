import { createCrypto, type DeviceCrypto } from "@chatara/crypto";
import wasmUrl from "@chatara/crypto/crypto.wasm?url";
import { loadCrypto } from "@chatara/crypto/web";
import { useEffect, useState } from "react";
import { desktop } from "./desktop.ts";
import { openDeviceKey } from "./deviceKey.ts";
import { deleteStores } from "./store.ts";

let opened: Promise<DeviceCrypto> | undefined;
let clearing: Promise<unknown> = Promise.resolve();

async function open() {
  await clearing;
  const wasm = await (await fetch(wasmUrl)).arrayBuffer();
  const { run } = await loadCrypto(wasm);
  return createCrypto(run, await openDeviceKey());
}

/** Enkripsi dengan kunci perangkat ini. Kuncinya dibuat kalau belum ada. */
export function openCrypto(): Promise<DeviceCrypto> {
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
  const [crypto, setCrypto] = useState<DeviceCrypto | null>();
  useEffect(() => {
    openCrypto().then(
      (ready) => setCrypto(() => ready),
      () => setCrypto(null),
    );
  }, []);
  return crypto;
}
