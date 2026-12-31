import { describe, expect, test } from "vitest";
import { z } from "zod";
import { createId, createIdAfter, timeOfId } from "../src/id.ts";

const isV7 = (id: string) => z.uuidv7().safeParse(id).success;
const timeOf = (id: string) => Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
const ascending = (ids: string[]) => {
  expect(ids.every(isV7)).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
  expect([...ids].sort()).toEqual(ids);
};

describe("createId", () => {
  test("UUIDv7 sah dan memuat waktunya", () => {
    const now = Date.now() + 60_000;
    const id = createId(now);
    expect(isV7(id)).toBe(true);
    expect(id).toBe(id.toLowerCase());
    expect(timeOf(id)).toBe(now);
  });

  test("milidetik sama: tetap naik", () => {
    const now = Date.now() + 120_000;
    ascending(Array.from({ length: 2000 }, () => createId(now)));
  });

  test("jam mundur: tetap naik", () => {
    const now = Date.now() + 180_000;
    ascending([createId(now), createId(now - 100_000), createId(0), createId(now + 1)]);
  });

  test("tanpa argumen: tetap naik", () => {
    ascending(Array.from({ length: 2000 }, () => createId()));
  });
});

test("timeOfId: waktu dibuatnya", () => {
  expect(timeOfId("018bcfe5-6800-7000-8000-000000000000")).toBe(0x018bcfe56800);
});

test("createIdAfter: lebih besar, tanpa memajukan ID berikutnya", () => {
  const future = "ffff0000-0000-7000-8000-000000000000";
  const after = createIdAfter(future);
  expect(after > future).toBe(true);
  expect(timeOfId(after)).toBe(timeOfId(future) + 1);
  expect(createId() < future).toBe(true);
  const past = createId();
  expect(createIdAfter(past) > past).toBe(true);
});
