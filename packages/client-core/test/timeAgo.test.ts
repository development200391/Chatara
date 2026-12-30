import { describe, expect, test } from "vitest";
import { timeAgo } from "../src/timeAgo.ts";

const NOW = Date.parse("2026-03-10T12:00:00.000Z");
const ago = (seconds: number) => timeAgo(new Date(NOW - seconds * 1000).toISOString(), NOW);

describe("timeAgo", () => {
  test.each([
    [0, "baru saja"],
    [59, "baru saja"],
    [60, "1 menit yang lalu"],
    [3599, "59 menit yang lalu"],
    [3600, "1 jam yang lalu"],
    [86_399, "23 jam yang lalu"],
    [86_400, "kemarin"],
    [172_799, "kemarin"],
    [172_800, "2 hari yang lalu"],
    [40 * 86_400, "40 hari yang lalu"],
  ])("%i detik: %s", (seconds, text) => {
    expect(ago(seconds)).toBe(text);
  });

  test("waktu di depan (jam perangkat tertinggal) tetap baru saja", () => {
    expect(ago(-3600)).toBe("baru saja");
  });
});
