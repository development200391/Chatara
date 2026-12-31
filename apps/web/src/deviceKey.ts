import { toBase64 } from "@chatara/crypto";
import Dexie, { type Table } from "dexie";
import { desktop } from "./desktop.ts";

/** Awalannya sama dengan penyimpanan chat, jadi ikut terhapus saat keluar. */
const DATABASE = "chatara-kunci";
const ID = "device";

interface WrappedKey {
  id: typeof ID;
  wrapper: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  sealed: ArrayBuffer;
}

const createKey = () => toBase64(crypto.getRandomValues(new Uint8Array(32)));

/** Kunci yang menyegel semua kunci enkripsi di perangkat ini. */
export const openDeviceKey = () => (desktop ? openDesktopKey(desktop) : openBrowserKey());

async function openDesktopKey({ readDeviceKey, writeDeviceKey }: NonNullable<typeof desktop>) {
  const known = await readDeviceKey();
  if (known) return known;
  const created = createKey();
  await writeDeviceKey(created);
  return created;
}

/** Dibungkus kunci yang tidak bisa dikeluarkan dari browser, jadi berkasnya saja tidak cukup. */
async function wrap(key: string): Promise<WrappedKey> {
  const algorithm = { name: "AES-GCM", length: 256 };
  const wrapper = await crypto.subtle.generateKey(algorithm, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(key);
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapper, bytes);
  return { id: ID, wrapper, iv, sealed };
}

async function unwrap({ wrapper, iv, sealed }: WrappedKey) {
  const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, wrapper, sealed);
  return new TextDecoder().decode(bytes);
}

async function openBrowserKey() {
  const db = new Dexie(DATABASE);
  db.version(1).stores({ keys: "id" });
  const keys: Table<WrappedKey, string> = db.table("keys");
  try {
    const known = await keys.get(ID);
    if (known) return await unwrap(known);
    const created = await wrap(createKey());
    // Tab lain bisa membuatnya bersamaan. Yang pertama tersimpan yang dipakai semua tab.
    const kept = await db.transaction("rw", keys, async () => {
      const first = await keys.get(ID);
      if (!first) await keys.add(created);
      return first ?? created;
    });
    return await unwrap(kept);
  } finally {
    db.close();
  }
}
