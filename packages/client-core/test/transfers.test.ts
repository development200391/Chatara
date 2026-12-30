import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createTransfers, type FileApi, type FileTransport } from "../src/transfers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const flush = () => vi.advanceTimersByTimeAsync(0);

interface Running {
  url: string;
  signal: AbortSignal;
  progress: (fraction: number) => void;
  finish: () => void;
}

function setup(uploadUrl: (id: string) => string | null = (id) => `unggah/${id}`) {
  const running = new Map<string, Running>();
  const calls: string[] = [];
  const api: FileApi = {
    async requestUpload(id, size) {
      calls.push(`minta unggah ${id} ${size}`);
      return uploadUrl(id);
    },
    async requestDownload(id) {
      calls.push(`minta unduh ${id}`);
      return `unduh/${id}`;
    },
  };
  const move: FileTransport["upload"] = (id, url, { signal, onProgress }) => {
    calls.push(`pindah ${id}`);
    return new Promise<void>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("dibatalkan")));
      running.set(id, { url, signal, progress: onProgress, finish: resolve });
    });
  };
  const transfers = createTransfers(api, { upload: move, download: move, async remove() {} });
  const of = (id: string) => {
    const found = running.get(id);
    if (!found) throw new Error(`${id} tidak berjalan`);
    return found;
  };
  return { transfers, running, calls, of };
}

describe("createTransfers", () => {
  test("satu file hanya dipindahkan sekali, dan bisa lagi setelah selesai", async () => {
    const { transfers, calls, of } = setup();
    const first = transfers.upload("a", 10);
    const second = transfers.upload("a", 10);
    expect(second).toBe(first);
    await flush();
    of("a").finish();
    await first;
    expect(calls).toEqual(["minta unggah a 10", "pindah a"]);
    expect(transfers.progressOf("a")).toBeUndefined();

    transfers.upload("a", 10);
    await flush();
    expect(calls).toHaveLength(4);
  });

  test("unduh memakai alamat dari server", async () => {
    const { transfers, of } = setup();
    const done = transfers.download("a", 1);
    await flush();
    expect(of("a").url).toBe("unduh/a");
    of("a").finish();
    await done;
  });

  test("sudah sampai di penyimpanan: tidak dipindahkan", async () => {
    const { transfers, calls } = setup(() => null);
    await transfers.upload("a", 10);
    expect(calls).toEqual(["minta unggah a 10"]);
  });

  test("paling banyak 3 unggahan dan 4 unduhan bersamaan", async () => {
    const { transfers, running, of } = setup();
    for (let i = 1; i <= 5; i++) transfers.upload(`n${i}`, 1);
    for (let i = 1; i <= 5; i++) transfers.download(`t${i}`, 1);
    await flush();
    const started = [...running.keys()].sort();
    expect(started).toEqual(["n1", "n2", "n3", "t1", "t2", "t3", "t4"]);
    // Yang menunggu giliran sudah dianggap berjalan.
    expect(transfers.progressOf("n4")).toBe(0);
    of("n1").finish();
    await flush();
    expect(running.has("n4")).toBe(true);
    expect(running.has("n5")).toBe(false);
    expect(running.has("t5")).toBe(false);
  });

  const MB = 1024 * 1024;

  test.each([
    ["upload", 1, 3],
    ["download", 2, 4],
  ] as const)(
    "%s: file di atas 5 MB antre sendiri (%i), kecil tetap %i",
    async (name, big, small) => {
      const { transfers, running, of } = setup();
      const move = (id: string, size: number) =>
        name === "upload" ? transfers.upload(id, size) : transfers.download(id, size);
      for (let i = 1; i <= 3; i++) move(`besar${i}`, 5 * MB + 1);
      // Tepat 5 MB masih dianggap kecil.
      for (let i = 1; i <= 5; i++) move(`kecil${i}`, 5 * MB);
      await flush();
      const count = (prefix: string) =>
        [...running.keys()].filter((id) => id.startsWith(prefix)).length;
      expect([count("besar"), count("kecil")]).toEqual([big, small]);

      // Yang kecil selesai tidak memberi giliran ke yang besar, dan sebaliknya.
      of("kecil1").finish();
      await flush();
      expect([count("besar"), count("kecil")]).toEqual([big, small + 1]);
      of("besar1").finish();
      await flush();
      expect([count("besar"), count("kecil")]).toEqual([big + 1, small + 1]);
    },
  );

  test("persen dibulatkan ke bawah, paling tinggi 99", async () => {
    const { transfers, of } = setup();
    transfers.upload("a", 10);
    await flush();
    for (const [fraction, percent] of [
      [0.129, 12],
      [0.999, 99],
      [1, 99],
    ] as const) {
      of("a").progress(fraction);
      expect(transfers.progressOf("a")).toBe(percent);
    }
  });

  test("subscribe: diberi tahu saat mulai, maju, dan selesai, sampai berhenti", async () => {
    const { transfers, of } = setup();
    const listener = vi.fn();
    const stop = transfers.subscribe(listener);
    const done = transfers.upload("a", 10);
    expect(listener).toHaveBeenCalledTimes(1);
    await flush();
    of("a").progress(0.5);
    of("a").progress(0.501);
    expect(listener).toHaveBeenCalledTimes(2);
    of("a").finish();
    await done;
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    transfers.upload("b", 10);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test("dibatalkan setelah 60 detik tanpa kemajuan", async () => {
    const { transfers, of } = setup();
    const failed = expect(transfers.upload("a", 10)).rejects.toThrow("Dibatalkan");
    await flush();
    await vi.advanceTimersByTimeAsync(59_000);
    // Kemajuan, sekecil apa pun, mengulang hitungannya.
    of("a").progress(0);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(of("a").signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(of("a").signal.aborted).toBe(true);
    await failed;
    expect(transfers.progressOf("a")).toBeUndefined();
  });

  test("waktu menunggu giliran tidak dihitung", async () => {
    const { transfers, of } = setup();
    for (const id of ["a", "b", "c", "d"]) transfers.upload(id, 1).catch(() => {});
    await flush();
    await vi.advanceTimersByTimeAsync(50_000);
    for (const id of ["a", "b", "c"]) of(id).progress(0.5);
    await vi.advanceTimersByTimeAsync(50_000);
    of("a").finish();
    await flush();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(of("d").signal.aborted).toBe(false);
  });

  test("cancel: hanya file itu, yang masih menunggu tidak pernah dimulai", async () => {
    const { transfers, running, calls, of } = setup();
    const results = ["a", "b", "c", "d"].map((id) =>
      transfers.upload(id, 1).then(
        () => "selesai",
        () => "batal",
      ),
    );
    await flush();
    transfers.cancel("d");
    transfers.cancel("a");
    transfers.cancel("tidak-ada");
    await flush();
    expect(of("b").signal.aborted).toBe(false);
    expect(running.has("d")).toBe(false);
    expect(calls.join()).not.toContain(" d");
    of("b").finish();
    of("c").finish();
    expect(await Promise.all(results)).toEqual(["batal", "selesai", "selesai", "batal"]);
  });

  test("cancel saat masih antre: langsung ditolak tanpa menunggu giliran", async () => {
    const { transfers, running, calls } = setup();
    for (const id of ["a", "b", "c"]) transfers.upload(id, 1).catch(() => {});
    const queued = expect(transfers.upload("d", 1)).rejects.toThrow("Dibatalkan");
    await flush();
    transfers.cancel("d");
    await queued;
    expect(transfers.progressOf("d")).toBeUndefined();
    expect(running.size).toBe(3);
    expect(calls.join()).not.toContain(" d");
  });

  test.each(["upload", "download"] as const)(
    "%s: cancel saat menunggu alamat, transport tidak dipanggil",
    async (name) => {
      let answer = (_url: string) => {};
      const address = () =>
        new Promise<string>((resolve) => {
          answer = resolve;
        });
      const move = vi.fn(async () => {});
      const transfers = createTransfers(
        { requestUpload: address, requestDownload: address },
        { upload: move, download: move, async remove() {} },
      );
      const done = name === "upload" ? transfers.upload("a", 1) : transfers.download("a", 1);
      const failed = expect(done).rejects.toThrow("Dibatalkan");
      await flush();
      transfers.cancel("a");
      await failed;
      expect(transfers.progressOf("a")).toBeUndefined();
      // Jawaban yang terlambat diabaikan.
      answer("alamat");
      await flush();
      expect(move).not.toHaveBeenCalled();
    },
  );

  test("cancelAll membatalkan semuanya", async () => {
    const { transfers, running } = setup();
    const done = Promise.allSettled([transfers.upload("a", 1), transfers.download("b", 1)]);
    await flush();
    transfers.cancelAll();
    expect((await done).map((each) => each.status)).toEqual(["rejected", "rejected"]);
    expect([...running.values()].every(({ signal }) => signal.aborted)).toBe(true);
  });
});
