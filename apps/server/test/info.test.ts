import { infoSchema } from "@chatara/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import type { InfoOptions } from "../src/info.ts";

const HOUR = 60 * 60 * 1000;
const checks = { database: async () => {}, redis: async () => {} };
const file = (name: string) => ({ name, browser_download_url: `https://contoh.id/${name}` });
const github = (tag: string, ...names: string[]) =>
  Response.json({ tag_name: tag, assets: names.map(file) });

describe("GET /v1/info", () => {
  const fake = vi.fn<typeof fetch>();
  const apps: ReturnType<typeof buildApp>[] = [];
  const start = (info?: InfoOptions) => {
    const app = buildApp({ checks, ...(info && { info }) });
    apps.push(app);
    return async () => {
      const response = await app.inject({ url: "/v1/info" });
      expect(response.statusCode, response.body).toBe(200);
      return infoSchema.parse(response.json());
    };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fake.mockReset();
    vi.stubGlobal("fetch", fake);
  });
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("tanpa repository: tidak menghubungi GitHub, release null", async () => {
    expect(await start()()).toEqual({ release: null, announcement: null });
    expect(await start({ announcement: "Halo" })()).toEqual({
      release: null,
      announcement: "Halo",
    });
    expect(fake).not.toHaveBeenCalled();
  });

  test("versi tanpa v, dan hanya berkas yang namanya cocok", async () => {
    const wanted = {
      android: "Chatara-1.2.3-android.apk",
      windows: "Chatara-1.2.3-windows.exe",
      "mac-arm64": "Chatara-1.2.3-mac-arm64.dmg",
      "mac-x64": "Chatara-1.2.3-mac-x64.dmg",
      linux: "Chatara-1.2.3-linux.AppImage",
    };
    fake.mockResolvedValue(
      github(
        "v1.2.3",
        ...Object.values(wanted),
        "Chatara-1.2.3-mac-arm64.zip",
        "Chatara-1.2.3-windows.exe.blockmap",
        "latest.yml",
        "Lain-1.2.3-android.apk",
      ),
    );
    const { release } = await start({ repository: "pemilik/repo" })();
    expect(release).toEqual({
      version: "1.2.3",
      downloads: Object.fromEntries(
        Object.entries(wanted).map(([key, name]) => [key, `https://contoh.id/${name}`]),
      ),
    });
    expect(fake.mock.calls[0]?.[0]).toBe(
      "https://api.github.com/repos/pemilik/repo/releases/latest",
    );
  });

  test("belum ada rilis (404): release null", async () => {
    fake.mockResolvedValue(new Response(null, { status: 404 }));
    expect((await start({ repository: "a/b" })()).release).toBeNull();
  });

  test.each([
    ["jaringan putus", () => Promise.reject(new Error("putus"))],
    ["GitHub menjawab 500", async () => new Response(null, { status: 500 })],
    ["tag yang aneh", async () => github("terbaru")],
    ["bukan JSON", async () => new Response("<html>")],
  ])("%s: rilis yang terakhir diketahui tetap dipakai", async (_name, fail) => {
    fake.mockResolvedValueOnce(github("v1.0.0")).mockImplementation(fail);
    const get = start({ repository: "a/b" });
    expect((await get()).release?.version).toBe("1.0.0");
    vi.advanceTimersByTime(HOUR + 1);
    expect((await get()).release?.version).toBe("1.0.0");
    expect(fake).toHaveBeenCalledTimes(2);
  });

  test("dicek paling sering sekali sejam", async () => {
    fake.mockImplementationOnce(async () => github("v1.0.0"));
    fake.mockImplementationOnce(async () => github("v1.1.0"));
    const get = start({ repository: "a/b" });
    await get();
    vi.advanceTimersByTime(HOUR);
    expect((await get()).release?.version).toBe("1.0.0");
    expect(fake).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect((await get()).release?.version).toBe("1.1.0");
    expect(fake).toHaveBeenCalledTimes(2);
  });

  test("dua permintaan bersamaan: satu fetch, keduanya dapat hasilnya", async () => {
    let answer: (response: Response) => void = () => {};
    fake.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const get = start({ repository: "a/b" });
    const both = Promise.all([get(), get()]);
    await vi.waitFor(() => expect(fake).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    answer(github("v2.0.0"));
    expect((await both).map(({ release }) => release?.version)).toEqual(["2.0.0", "2.0.0"]);
    expect(fake).toHaveBeenCalledTimes(1);
  });
});
