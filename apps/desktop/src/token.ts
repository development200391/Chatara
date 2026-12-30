import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app, safeStorage } from "electron";

const path = () => join(app.getPath("userData"), "session");

/** Token yang tidak bisa dienkripsi. Hilang saat aplikasinya ditutup, jadi harus masuk lagi. */
let unsaved: string | null = null;

/** Token refresh, dienkripsi dengan kunci milik akun sistem operasinya. */
export async function readToken(): Promise<string | null> {
  if (unsaved) return unsaved;
  try {
    const { result } = await safeStorage.decryptStringAsync(await readFile(path()));
    return result;
  } catch {
    // Belum pernah masuk, atau berkasnya disalin dari komputer lain.
    return null;
  }
}

export async function writeToken(token: string | null) {
  unsaved = null;
  if (token === null) return rm(path(), { force: true });
  let encrypted: Buffer;
  try {
    encrypted = await safeStorage.encryptStringAsync(token);
  } catch {
    // Contohnya di Linux yang tidak punya penyimpanan kunci. Lebih baik daripada tidak bisa masuk.
    unsaved = token;
    return rm(path(), { force: true });
  }
  // Ditulis ke berkas lain dulu, supaya yang lama tidak rusak kalau listriknya mati.
  const next = `${path()}.next`;
  await writeFile(next, encrypted);
  await rename(next, path());
}
