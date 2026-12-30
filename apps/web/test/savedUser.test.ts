import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { savedUser } from "../src/savedUser.ts";

const USER = {
  id: crypto.randomUUID(),
  phone: "+6281234567890",
  name: "Budi",
  about: null,
  avatarKey: null,
};
const items = new Map<string, string>();
const storage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};

beforeEach(() => vi.stubGlobal("localStorage", storage));
afterEach(() => {
  items.clear();
  vi.unstubAllGlobals();
});

describe("savedUser", () => {
  test("simpan, baca, hapus", () => {
    expect(savedUser.read()).toBeUndefined();
    savedUser.write(USER);
    expect(savedUser.read()).toEqual(USER);
    savedUser.remove();
    expect(savedUser.read()).toBeUndefined();
  });

  test.each(["{rusak", "null", "1", '{"name":"Budi"}'])("isi %s dianggap tidak ada", (value) => {
    savedUser.write(USER);
    for (const key of items.keys()) items.set(key, value);
    expect(savedUser.read()).toBeUndefined();
  });

  test("penyimpanan penuh atau dimatikan tidak melempar", () => {
    const fail = () => {
      throw new Error("penuh");
    };
    vi.stubGlobal("localStorage", { ...storage, getItem: fail, setItem: fail });
    expect(() => savedUser.write(USER)).not.toThrow();
    expect(savedUser.read()).toBeUndefined();
  });
});
