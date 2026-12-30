import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createWorker } from "../src/worker.ts";

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** Tugas yang selesainya ditentukan tes. */
function manual() {
  const calls: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const task = vi.fn(() => new Promise<void>((resolve, reject) => calls.push({ resolve, reject })));
  const finish = async (ok = true) => {
    const call = calls.shift();
    if (!call) throw new Error("tidak ada tugas berjalan");
    if (ok) call.resolve();
    else call.reject(new Error("gagal"));
    await advance(0);
  };
  return { task, finish };
}

const failing = () => vi.fn((): Promise<void> => Promise.reject(new Error("gagal")));

/** Menunggu `ms` tanpa percobaan, lalu satu percobaan tepat di akhirnya. */
async function expectRetryAfter(task: ReturnType<typeof failing>, ms: number) {
  const before = task.mock.calls.length;
  await advance(ms - 1);
  expect(task).toHaveBeenCalledTimes(before);
  await advance(1);
  expect(task).toHaveBeenCalledTimes(before + 1);
}

describe("createWorker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("tidak tumpang tindih; dipanggil saat berjalan diulang sekali", async () => {
    const { task, finish } = manual();
    const worker = createWorker(task);
    worker.run();
    worker.run();
    worker.run();
    worker.runNow();
    expect(task).toHaveBeenCalledTimes(1);
    await finish();
    expect(task).toHaveBeenCalledTimes(2);
    await finish();
    expect(task).toHaveBeenCalledTimes(2);
    worker.run();
    expect(task).toHaveBeenCalledTimes(3);
    await finish();
  });

  test("jeda 1, 2, 4, 8, 16, lalu tetap 30 detik", async () => {
    const task = failing();
    const worker = createWorker(task);
    await worker.run();
    for (const seconds of [1, 2, 4, 8, 16, 30, 30]) await expectRetryAfter(task, seconds * 1000);
    worker.stop();
  });

  test("jeda kembali ke awal setelah berhasil", async () => {
    const task = failing();
    const worker = createWorker(task);
    await worker.run();
    await expectRetryAfter(task, 1000);
    task.mockImplementationOnce(() => Promise.resolve());
    await expectRetryAfter(task, 2000);
    await advance(60_000);
    expect(task).toHaveBeenCalledTimes(3);
    await worker.run();
    await expectRetryAfter(task, 1000);
    worker.stop();
  });

  test("runNow tidak menunggu jeda dan jedanya mulai dari awal", async () => {
    const task = failing();
    const worker = createWorker(task);
    await worker.run();
    await expectRetryAfter(task, 1000);
    await expectRetryAfter(task, 2000);
    await worker.runNow();
    expect(task).toHaveBeenCalledTimes(4);
    // Timer lama sudah dibatalkan, jadi hanya ada satu percobaan berikutnya.
    expect(vi.getTimerCount()).toBe(1);
    await expectRetryAfter(task, 1000);
    worker.stop();
  });

  test("stop menghentikan percobaan ulang", async () => {
    const task = failing();
    const worker = createWorker(task);
    await worker.run();
    worker.stop();
    await advance(120_000);
    await worker.run();
    await worker.runNow();
    expect(task).toHaveBeenCalledTimes(1);
  });

  test("stop saat berjalan: tidak diulang, berhasil atau gagal", async () => {
    for (const ok of [true, false]) {
      const { task, finish } = manual();
      const worker = createWorker(task);
      worker.run();
      worker.run();
      worker.stop();
      await finish(ok);
      await advance(120_000);
      expect(task).toHaveBeenCalledTimes(1);
    }
  });
});
