import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app, safeStorage } from "electron";

/** Satu rahasia di berkasnya sendiri, dienkripsi dengan kunci milik akun sistem operasinya. */
function createSecret(file: string) {
  const path = () => join(app.getPath("userData"), file);
  /** Yang tidak bisa dienkripsi. Hilang saat aplikasinya ditutup, jadi harus masuk lagi. */
  let unsaved: string | null = null;

  return {
    async read(): Promise<string | null> {
      if (unsaved) return unsaved;
      try {
        const { result } = await safeStorage.decryptStringAsync(await readFile(path()));
        return result;
      } catch {
        // Belum pernah masuk, atau berkasnya disalin dari komputer lain.
        return null;
      }
    },

    async write(value: string | null) {
      unsaved = null;
      if (value === null) return rm(path(), { force: true });
      let encrypted: Buffer;
      try {
        encrypted = await safeStorage.encryptStringAsync(value);
      } catch {
        // Contohnya di Linux yang tidak punya penyimpanan kunci. Lebih baik daripada tidak bisa
        // masuk.
        unsaved = value;
        return rm(path(), { force: true });
      }
      // Ditulis ke berkas lain dulu, supaya yang lama tidak rusak kalau listriknya mati.
      const next = `${path()}.next`;
      await writeFile(next, encrypted);
      await rename(next, path());
    },
  };
}

export const refreshToken = createSecret("session");
/** Kunci yang menyegel semua kunci enkripsi di komputer ini. */
export const deviceKey = createSecret("key");
