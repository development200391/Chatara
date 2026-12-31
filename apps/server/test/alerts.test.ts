import { DrizzleQueryError } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAlerts } from "../src/alerts.ts";

const MINUTE = 60_000;
const URL = "https://kabar.contoh.id/x";

describe("kabar kesalahan", () => {
  const fake = vi.fn<typeof fetch>();
  const onFailure = vi.fn();
  const bodies = () => fake.mock.calls.map(([, init]) => init?.body as string);

  beforeEach(() => {
    vi.useFakeTimers();
    fake.mockReset().mockResolvedValue(new Response());
    onFailure.mockReset();
    vi.stubGlobal("fetch", fake);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("dikumpulkan 5 detik, yang sama dihitung", async () => {
    const alert = createAlerts(URL, onFailure);
    alert(new TypeError("a"));
    await vi.advanceTimersByTimeAsync(4999);
    alert(new TypeError("a"));
    alert(new RangeError("b"));
    expect(fake).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fake).toHaveBeenCalledOnce();
    expect(fake.mock.calls[0]).toEqual([URL, expect.objectContaining({ method: "POST" })]);
    expect(bodies()[0]).toMatch(/^Chatara: ada kesalahan di server\.\n2x TypeError.*\n1x Range/);
  });

  test("diam 15 menit, yang datang saat diam dikirim sesudahnya", async () => {
    const alert = createAlerts(URL, onFailure);
    alert(new Error("a"));
    await vi.advanceTimersByTimeAsync(5000);
    alert(new TypeError("b"));
    await vi.advanceTimersByTimeAsync(15 * MINUTE - 1);
    expect(fake).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake).toHaveBeenCalledTimes(2);
    expect(bodies()[1]).toContain("1x TypeError");

    // Tidak ada apa-apa selama diam, jadi tidak ada kiriman, dan berikutnya kembali 5 detik.
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(fake).toHaveBeenCalledTimes(2);
    alert(new Error("c"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake).toHaveBeenCalledTimes(3);
  });

  test("isinya jenis, kode, dan tempat, tanpa pesan kesalahan", async () => {
    const alert = createAlerts(URL, onFailure);
    const cause = Object.assign(new Error("RAHASIA-pesan"), { code: "23505" });
    const failed = new DrizzleQueryError("select RAHASIA-query", ["+6281234509876"], cause);
    failed.stack = "Error: RAHASIA\n    at save (/app/apps/server/src/chat/messages.ts:12:3)";
    alert(failed);
    const other = new Error("RAHASIA-lain\n    baris kedua RAHASIA");
    other.stack = `Error: ${other.message}\n    at x (D:\\a\\src\\keys\\keys.ts:7:1)`;
    alert(other);
    await vi.advanceTimersByTimeAsync(5000);
    expect(bodies()[0]?.split("\n").slice(1)).toEqual([
      "1x Error 23505 di src/chat/messages.ts:12",
      "1x Error di src\\keys\\keys.ts:7",
    ]);
  });

  test("fetch gagal memanggil onFailure", async () => {
    const failure = new Error("putus");
    fake.mockRejectedValue(failure);
    createAlerts(URL, onFailure)(new Error("a"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(onFailure).toHaveBeenCalledWith(failure);
  });
});
