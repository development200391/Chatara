import "fake-indexeddb/auto";
import type { DesktopBridge } from "@chatara/shared";
import Dexie from "dexie";
import { afterEach, describe, expect, test, vi } from "vitest";
import { openDeviceKey } from "../src/deviceKey.ts";
import { deleteStores } from "../src/store.ts";

const system = vi.hoisted(() => ({ desktop: undefined as DesktopBridge | undefined }));
vi.mock("../src/desktop.ts", () => ({
  get desktop() {
    return system.desktop;
  },
}));

afterEach(async () => {
  system.desktop = undefined;
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
});

async function record() {
  const db = new Dexie("chatara-kunci");
  await db.open();
  const found = await db.table("keys").get("device");
  db.close();
  return found;
}

describe("kunci perangkat di browser", () => {
  test("43 huruf base64, sama setelah dibuka lagi", async () => {
    const key = await openDeviceKey();
    expect(key).toMatch(/^[A-Za-z0-9+/]{43}$/);
    expect(await openDeviceKey()).toBe(key);
  });

  test("dua pembukaan pertama bersamaan mendapat kunci yang sama", async () => {
    const [first, second] = await Promise.all([openDeviceKey(), openDeviceKey()]);
    expect(second).toBe(first);
    expect(await openDeviceKey()).toBe(first);
  });

  test("yang tersimpan bukan kunci polos, pembungkusnya tidak bisa dikeluarkan", async () => {
    const key = await openDeviceKey();
    const saved = await record();
    expect(Object.keys(saved).sort()).toEqual(["id", "iv", "sealed", "wrapper"]);
    expect(Buffer.from(saved.sealed).toString("latin1")).not.toContain(key);
    expect(saved.wrapper.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", saved.wrapper)).rejects.toThrow();
  });

  test("ikut terhapus oleh deleteStores, lalu dibuat yang baru", async () => {
    const key = await openDeviceKey();
    await deleteStores();
    expect(await Dexie.getDatabaseNames()).toEqual([]);
    expect(await openDeviceKey()).not.toBe(key);
  });
});

describe("kunci perangkat di desktop", () => {
  function bridge(saved: string | null) {
    const readDeviceKey = vi.fn(async () => saved);
    const writeDeviceKey = vi.fn(async (key: string | null) => {
      saved = key;
    });
    system.desktop = { readDeviceKey, writeDeviceKey } as Partial<DesktopBridge> as DesktopBridge;
    return writeDeviceKey;
  }

  test("dibuat sekali, disimpan lewat aplikasinya, bukan di browser", async () => {
    const write = bridge(null);
    const key = await openDeviceKey();
    expect(key).toMatch(/^[A-Za-z0-9+/]{43}$/);
    expect(await openDeviceKey()).toBe(key);
    expect(write.mock.calls).toEqual([[key]]);
    expect(await Dexie.getDatabaseNames()).toEqual([]);
  });

  test("yang sudah ada dipakai, tidak ditulis ulang", async () => {
    const write = bridge("tersimpan");
    expect(await openDeviceKey()).toBe("tersimpan");
    expect(write).not.toHaveBeenCalled();
  });
});
