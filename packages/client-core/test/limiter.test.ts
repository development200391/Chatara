import { expect, test } from "vitest";
import { createLimiter } from "../src/limiter.ts";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Tugas yang selesai atau gagal kalau disuruh. */
function tasks() {
  const started: number[] = [];
  const finish = new Map<number, (error?: Error) => void>();
  const task = (id: number) => () =>
    new Promise<number>((resolve, reject) => {
      started.push(id);
      finish.set(id, (error) => (error ? reject(error) : resolve(id)));
    });
  return { started, task, finish: (id: number, error?: Error) => finish.get(id)?.(error) };
}

test("paling banyak max bersamaan, yang menunggu jalan sesuai urutan", async () => {
  const limit = createLimiter(2);
  const { started, task, finish } = tasks();
  const results = [1, 2, 3, 4].map((id) => limit(task(id)));
  await flush();
  expect(started).toEqual([1, 2]);
  finish(2);
  await flush();
  expect(started).toEqual([1, 2, 3]);
  finish(1);
  await flush();
  expect(started).toEqual([1, 2, 3, 4]);
  finish(3);
  finish(4);
  expect(await Promise.all(results)).toEqual([1, 2, 3, 4]);
});

test("tugas yang gagal tetap melepas tempatnya", async () => {
  const limit = createLimiter(1);
  const { started, task, finish } = tasks();
  const first = limit(task(1));
  const second = limit(task(2));
  finish(1, new Error("rusak"));
  await expect(first).rejects.toThrow("rusak");
  await flush();
  expect(started).toEqual([1, 2]);
  finish(2);
  expect(await second).toBe(2);

  // Setelah kosong, tempatnya kembali utuh: satu jalan, satu menunggu.
  limit(task(3));
  limit(task(4));
  await flush();
  expect(started).toEqual([1, 2, 3]);
});
