import { describe, expect, test } from "vitest";
import { ANNOUNCEMENT_MAX, infoSchema, isNewer, releaseSchema } from "../src/index.ts";

describe("isNewer", () => {
  test.each([
    ["0.10.0", "0.9.0"],
    ["1.0.0", "0.99.99"],
    ["0.1.1", "0.1.0"],
    ["0.2.0", "0.1.9"],
  ])("%s lebih baru dari %s", (version, current) => {
    expect(isNewer(version, current)).toBe(true);
    expect(isNewer(current, version)).toBe(false);
  });

  test("versi yang sama bukan lebih baru", () => {
    expect(isNewer("1.2.3", "1.2.3")).toBe(false);
  });
});

const release = {
  version: "1.2.3",
  downloads: { android: "https://contoh.id/a.apk", "mac-x64": "https://contoh.id/a.dmg" },
};

describe("releaseSchema", () => {
  test("diterima: sebagian berkas saja, atau tanpa berkas", () => {
    expect(releaseSchema.parse(release)).toEqual(release);
    expect(releaseSchema.safeParse({ ...release, downloads: {} }).success).toBe(true);
  });

  test.each([
    { version: "v1.2.3" },
    { version: "1.2" },
    { version: "1.2.3-beta" },
    { downloads: { ios: "https://contoh.id/a" } },
    { downloads: { android: "http://contoh.id/a.apk" } },
    { downloads: { android: "javascript:alert(1)" } },
  ])("menolak %o", (wrong) => {
    expect(releaseSchema.safeParse({ ...release, ...wrong }).success).toBe(false);
  });
});

describe("infoSchema", () => {
  test("rilis dan pengumuman boleh null, tapi harus ada", () => {
    for (const info of [
      { release: null, announcement: null },
      { release, announcement: "x".repeat(ANNOUNCEMENT_MAX) },
    ]) {
      expect(infoSchema.parse(info)).toEqual(info);
    }
    expect(infoSchema.safeParse({ release: null }).success).toBe(false);
    const long = { release: null, announcement: "x".repeat(ANNOUNCEMENT_MAX + 1) };
    expect(infoSchema.safeParse(long).success).toBe(false);
  });
});
