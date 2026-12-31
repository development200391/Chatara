import { createRequire } from "node:module";
import { describe, expect, test, vi } from "vitest";
import { readAnnouncement } from "../src/storage.ts";

const saved = vi.hoisted(() => new Map<string, string>());
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => saved.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void saved.set(key, value),
  deleteItemAsync: async (key: string) => void saved.delete(key),
}));

const require = createRequire(import.meta.url);

test("readAnnouncement: kosong dulu, lalu pengumuman yang terakhir ditutup", async () => {
  await expect(readAnnouncement.get()).resolves.toBeNull();
  await readAnnouncement.set("lama");
  await readAnnouncement.set("baru");
  await expect(readAnnouncement.get()).resolves.toBe("baru");
});

test.each([
  ["0.1.0", 100],
  ["1.2.3", 10203],
  ["2.0.0", 20000],
])("app.config.js: versi %s menjadi versionCode %i", (version, versionCode) => {
  const configure = require("../app.config.js");
  const config = configure({ config: { version, android: { package: "id.chatara.app" } } });
  expect(config.android).toMatchObject({ package: "id.chatara.app", versionCode });
});

describe("withReleaseSigning", () => {
  /** Bagian build.gradle buatan Expo yang diubah. */
  const TEMPLATE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
            def enableShrinkResources = 'false'
        }
    }
}
`;

  async function apply(contents: string): Promise<string> {
    const plugin = require("../plugins/withReleaseSigning.js");
    const config = plugin({ name: "Chatara", slug: "chatara" });
    const result = await config.mods.android.appBuildGradle({
      ...config,
      modResults: { language: "groovy", contents },
      modRequest: { nextMod: async (next: unknown) => next },
    });
    return result.modResults.contents;
  }

  test("rilis memakai keystore kalau env diisi, dan kunci percobaan kalau tidak", async () => {
    const gradle = await apply(TEMPLATE);
    expect(gradle).toContain(
      "signingConfig System.getenv('CHATARA_KEYSTORE') ? signingConfigs.release : signingConfigs.debug\n            def enableShrinkResources",
    );
    expect(gradle).toMatch(
      /signingConfigs \{\n\s+release \{\n\s+def keystore = System\.getenv\('CHATARA_KEYSTORE'\)\n\s+if \(keystore\)/,
    );
    expect(gradle).toContain("storePassword System.getenv('CHATARA_KEYSTORE_PASSWORD')");
    expect(gradle).toContain("keyAlias 'chatara'");
    // APK percobaan tidak berubah.
    expect(gradle).toContain("debug {\n            signingConfig signingConfigs.debug\n        }");
  });

  test("build.gradle yang bentuknya berubah membuat build gagal", async () => {
    await expect(async () => apply("android {}\n")).rejects.toThrow("Sesuaikan");
  });
});
