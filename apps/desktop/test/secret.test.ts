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

/** Dimuat ulang tiap tes, supaya rahasia di memori tidak terbawa. */
const load = () => import("../src/secret.ts");

beforeEach(() => {
  system.folder = mkdtempSync(join(tmpdir(), "chatara-token-"));
  system.canEncrypt = true;
  vi.resetModules();
});
afterEach(() => rmSync(system.folder, { recursive: true, force: true }));

describe.each([
  ["refreshToken", "session"],
  ["deviceKey", "key"],
] as const)("%s", (name, fileName) => {
  const file = () => join(system.folder, fileName);
  const open = async () => (await load())[name];

  test("simpan lalu baca, berkasnya bukan isi polos", async () => {
    const { read, write } = await open();
    expect(await read()).toBeNull();
    await write("rahasia");
    expect(await read()).toBe("rahasia");
    expect(readFileSync(file(), "utf8")).not.toContain("rahasia");
    expect(existsSync(`${file()}.next`)).toBe(false);
  });

  test("null menghapus berkas", async () => {
    const { read, write } = await open();
    await write("rahasia");
    await write(null);
    expect(existsSync(file())).toBe(false);
    expect(await read()).toBeNull();
    await expect(write(null)).resolves.toBeUndefined();
  });

  test("berkas rusak terbaca null", async () => {
    const { read } = await open();
    writeFileSync(file(), "rusak");
    expect(await read()).toBeNull();
  });

  test("enkripsi gagal: disimpan di memori saja, sampai berhasil lagi", async () => {
    const { read, write } = await open();
    await write("lama");
    system.canEncrypt = false;
    await write("sementara");
    expect(existsSync(file())).toBe(false);
    expect(await read()).toBe("sementara");

    system.canEncrypt = true;
    await write("baru");
    expect(existsSync(file())).toBe(true);
    expect(await read()).toBe("baru");
    // Dibaca dari berkas, bukan dari memori.
    rmSync(file());
    expect(await read()).toBeNull();
  });
});

test("token dan kunci perangkat tidak saling memengaruhi", async () => {
  const { refreshToken, deviceKey } = await load();
  await refreshToken.write("token");
  await deviceKey.write("kunci");
  expect(await refreshToken.read()).toBe("token");
  expect(await deviceKey.read()).toBe("kunci");

  await refreshToken.write(null);
  expect(await deviceKey.read()).toBe("kunci");

  // Yang tertahan di memori juga milik masing-masing.
  system.canEncrypt = false;
  await refreshToken.write("sementara");
  expect(await refreshToken.read()).toBe("sementara");
  expect(await deviceKey.read()).toBe("kunci");
});
