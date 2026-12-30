import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const system = vi.hoisted(() => ({ folder: "", canEncrypt: true }));

// Enkripsi tiruan: cukup supaya isi berkasnya berbeda dari token, dan berkas lain ditolak.
vi.mock("electron", () => ({
  app: { getPath: () => system.folder },
  safeStorage: {
    async encryptStringAsync(text: string) {
      if (!system.canEncrypt) throw new Error("tidak ada penyimpanan kunci");
      return Buffer.from(`kunci:${Buffer.from(text).toString("base64")}`);
    },
    async decryptStringAsync(data: Buffer) {
      const [key, value] = data.toString().split(":");
      if (key !== "kunci" || !value) throw new Error("bukan milik akun ini");
      return { result: Buffer.from(value, "base64").toString() };
    },
  },
}));

const file = () => join(system.folder, "session");
/** Dimuat ulang tiap tes, supaya token di memori tidak terbawa. */
const load = () => import("../src/token.ts");

beforeEach(() => {
  system.folder = mkdtempSync(join(tmpdir(), "chatara-token-"));
  system.canEncrypt = true;
  vi.resetModules();
});
afterEach(() => rmSync(system.folder, { recursive: true, force: true }));

describe("token", () => {
  test("simpan lalu baca, berkasnya bukan token polos", async () => {
    const { readToken, writeToken } = await load();
    expect(await readToken()).toBeNull();
    await writeToken("rahasia");
    expect(await readToken()).toBe("rahasia");
    expect(readFileSync(file(), "utf8")).not.toContain("rahasia");
    expect(existsSync(`${file()}.next`)).toBe(false);
  });

  test("null menghapus berkas", async () => {
    const { readToken, writeToken } = await load();
    await writeToken("rahasia");
    await writeToken(null);
    expect(existsSync(file())).toBe(false);
    expect(await readToken()).toBeNull();
    await expect(writeToken(null)).resolves.toBeUndefined();
  });

  test("berkas rusak terbaca null", async () => {
    const { readToken } = await load();
    writeFileSync(file(), "rusak");
    expect(await readToken()).toBeNull();
  });

  test("enkripsi gagal: disimpan di memori saja, sampai berhasil lagi", async () => {
    const { readToken, writeToken } = await load();
    await writeToken("lama");
    system.canEncrypt = false;
    await writeToken("sementara");
    expect(existsSync(file())).toBe(false);
    expect(await readToken()).toBe("sementara");

    system.canEncrypt = true;
    await writeToken("baru");
    expect(existsSync(file())).toBe(true);
    expect(await readToken()).toBe("baru");
    // Dibaca dari berkas, bukan dari memori.
    rmSync(file());
    expect(await readToken()).toBeNull();
  });
});
