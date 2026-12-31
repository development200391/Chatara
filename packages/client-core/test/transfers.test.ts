import { sealedSize } from "@chatara/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  createTransfers,
  type FileApi,
  type FileTransport,
  type TransferFile,
  transferName,
} from "../src/transfers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const flush = () => vi.advanceTimersByTimeAsync(0);
const secret = { key: "A".repeat(43), digest: "" };
const file = (id: string, size = 1): TransferFile => ({ id, size });
/** File tanpa `secret` adalah foto. */
const nameOf = (id: string) => transferName({ id });

interface Running {
  url: string | null;
  file: TransferFile;
  signal: AbortSignal;
  progress: (fraction: number) => void;
  finish: (digest?: string) => void;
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
  const move: FileTransport["upload"] = (file, url, { signal, onProgress }) => {
    calls.push(`pindah ${file.id}`);
    return new Promise<string>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("dibatalkan")));
      const finish = (digest = "") => resolve(digest);
      running.set(file.id, { url, file, signal, progress: onProgress, finish });
    });
  };
  const download: FileTransport["download"] = async (file, url, options) => {
    await move(file, url, options);
  };
  const transfers = createTransfers(api, {
    upload: move,
    download,
    async remove() {},
    async removePhoto() {},
  });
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
    const first = transfers.upload(file("a", 10));
    const second = transfers.upload(file("a", 10));
    expect(second).toBe(first);
    await flush();
    of("a").finish();
    await first;
    expect(calls).toEqual(["minta unggah a 10", "pindah a"]);
    expect(transfers.progressOf(nameOf("a"))).toBeUndefined();

    transfers.upload(file("a", 10));
    await flush();
    expect(calls).toHaveLength(4);
  });

  test("unduh memakai alamat dari server", async () => {
    const { transfers, of } = setup();
    const done = transfers.download(file("a"));
    await flush();
    expect(of("a").url).toBe("unduh/a");
    of("a").finish();
    await done;
  });

  test("dikunci: minta ukuran setelah dikunci, hasilnya digest dari transport", async () => {
    const { transfers, calls, of } = setup();
    const sealed = { id: "a", size: 65_537, secret };
    const done = transfers.upload(sealed);
    await flush();
    expect(calls[0]).toBe(`minta unggah a ${sealedSize(65_537)}`);
    expect(of("a").file).toEqual(sealed);
    of("a").finish("sidik");
    expect(await done).toBe("sidik");
  });

  test("tanpa secret: minta ukuran aslinya, digest kosong", async () => {
    const { transfers, calls, of } = setup();
    const done = transfers.upload(file("a", 65_537));
    await flush();
    expect(calls[0]).toBe("minta unggah a 65537");
    of("a").finish();
    expect(await done).toBe("");
  });

  test("sudah sampai di penyimpanan: tanpa alamat, digest tetap dihitung", async () => {
    const { transfers, of } = setup(() => null);
    const done = transfers.upload({ id: "a", size: 10, secret });
    await flush();
    expect(of("a").url).toBeNull();
    of("a").finish("sidik");
    expect(await done).toBe("sidik");
  });

  test("cancel selama mengunci: ditolak, dan transport diberi tahu", async () => {
    const { transfers, of } = setup(() => null);
    const failed = expect(transfers.upload({ id: "a", size: 10, secret })).rejects.toThrow(
      "Dibatalkan",
    );
    await flush();
    transfers.cancel("a");
    await failed;
    expect(of("a").signal.aborted).toBe(true);
  });

  test("paling banyak 3 unggahan dan 4 unduhan bersamaan", async () => {
    const { transfers, running, of } = setup();
    for (let i = 1; i <= 5; i++) transfers.upload(file(`n${i}`));
    for (let i = 1; i <= 5; i++) transfers.download(file(`t${i}`));
    await flush();
    const started = [...running.keys()].sort();
    expect(started).toEqual(["n1", "n2", "n3", "t1", "t2", "t3", "t4"]);
    // Yang menunggu giliran sudah dianggap berjalan.
    expect(transfers.progressOf(nameOf("n4"))).toBe(0);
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
        name === "upload" ? transfers.upload(file(id, size)) : transfers.download(file(id, size));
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
    transfers.upload(file("a", 10));
    await flush();
    for (const [fraction, percent] of [
      [0.129, 12],
      [0.999, 99],
      [1, 99],
    ] as const) {
      of("a").progress(fraction);
      expect(transfers.progressOf(nameOf("a"))).toBe(percent);
    }
  });

  test("subscribe: diberi tahu saat mulai, maju, dan selesai, sampai berhenti", async () => {
    const { transfers, of } = setup();
    const listener = vi.fn();
    const stop = transfers.subscribe(listener);
    const done = transfers.upload(file("a", 10));
    expect(listener).toHaveBeenCalledTimes(1);
    await flush();
    of("a").progress(0.5);
    of("a").progress(0.501);
    expect(listener).toHaveBeenCalledTimes(2);
    of("a").finish();
    await done;
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    transfers.upload(file("b", 10));
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test("dibatalkan setelah 60 detik tanpa kemajuan", async () => {
    const { transfers, of } = setup();
    const failed = expect(transfers.upload(file("a", 10))).rejects.toThrow("Dibatalkan");
    await flush();
    await vi.advanceTimersByTimeAsync(59_000);
    // Kemajuan, sekecil apa pun, mengulang hitungannya.
    of("a").progress(0);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(of("a").signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(of("a").signal.aborted).toBe(true);
    await failed;
    expect(transfers.progressOf(nameOf("a"))).toBeUndefined();
  });

  test("waktu menunggu giliran tidak dihitung", async () => {
    const { transfers, of } = setup();
    for (const id of ["a", "b", "c", "d"]) transfers.upload(file(id)).catch(() => {});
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
      transfers.upload(file(id)).then(
        () => "selesai",
        () => "batal",
      ),
    );
    await flush();
    transfers.cancel(nameOf("d"));
    transfers.cancel(nameOf("a"));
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
    for (const id of ["a", "b", "c"]) transfers.upload(file(id)).catch(() => {});
    const queued = expect(transfers.upload(file("d"))).rejects.toThrow("Dibatalkan");
    await flush();
    transfers.cancel(nameOf("d"));
    await queued;
    expect(transfers.progressOf(nameOf("d"))).toBeUndefined();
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
      const move = vi.fn(async () => "");
      const transfers = createTransfers(
        { requestUpload: address, requestDownload: address },
        {
          upload: move,
          download: async () => void (await move()),
          async remove() {},
          async removePhoto() {},
        },
      );
      const sealed = { id: "a", size: 1, secret };
      const done = name === "upload" ? transfers.upload(sealed) : transfers.download(sealed);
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
    const done = Promise.allSettled([transfers.upload(file("a")), transfers.download(file("b"))]);
    await flush();
    transfers.cancelAll();
    expect((await done).map((each) => each.status)).toEqual(["rejected", "rejected"]);
    expect([...running.values()].every(({ signal }) => signal.aborted)).toBe(true);
  });
});

test("transferName: foto profil punya nama sendiri", () => {
  expect(transferName({ id: "a" })).toBe("foto:a");
  expect(transferName({ id: "a", secret })).toBe("a");
});

test("foto dan file dengan ID sama tidak saling memakai atau membatalkan", async () => {
  const signals: AbortSignal[] = [];
  const move = (_file: TransferFile, _url: string, { signal }: { signal: AbortSignal }) => {
    signals.push(signal);
    return new Promise<void>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("dibatalkan")));
    });
  };
  const transfers = createTransfers(
    { requestUpload: async () => null, requestDownload: async () => "unduh" },
    { upload: async () => "", download: move, async remove() {}, async removePhoto() {} },
  );
  const photo = transfers.download({ id: "a", size: 1 });
  const file = transfers.download({ id: "a", size: 1, secret });
  const cancelled = expect(photo).rejects.toThrow("Dibatalkan");
  await flush();
  expect(signals).toHaveLength(2);
  transfers.cancel(transferName({ id: "a" }));
  await cancelled;
  expect(signals.map((each) => each.aborted)).toEqual([true, false]);
  expect(transfers.progressOf("a")).toBe(0);
  const rest = expect(file).rejects.toThrow("Dibatalkan");
  transfers.cancelAll();
  await rest;
});
