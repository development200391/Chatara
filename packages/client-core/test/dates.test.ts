import { describe, expect, test } from "vitest";
import { formatDay, formatShort } from "../src/dates.ts";

// Dibuat dari waktu lokal, jadi hasilnya sama di zona waktu mana pun.
const local = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  new Date(year, month - 1, day, hour, minute);
const iso = (...parts: Parameters<typeof local>) => local(...parts).toISOString();

const now = local(2026, 3, 10, 15, 30);

describe("formatDay", () => {
  test("hari ini dan kemarin", () => {
    expect(formatDay(iso(2026, 3, 10, 0, 0), now)).toBe("Hari ini");
    expect(formatDay(iso(2026, 3, 10, 23, 59), now)).toBe("Hari ini");
    expect(formatDay(iso(2026, 3, 9, 0, 0), now)).toBe("Kemarin");
  });

  test("23.59 lawan 00.01 sudah kemarin", () => {
    expect(formatDay(iso(2026, 3, 9, 23, 59), local(2026, 3, 10, 0, 1))).toBe("Kemarin");
  });

  test("tanggal lama lengkap", () => {
    expect(formatDay(iso(2026, 3, 8, 23, 59), now)).toBe("8 Maret 2026");
    expect(formatDay(iso(2025, 12, 5), now)).toBe("5 Desember 2025");
  });

  test("kemarin melewati pergantian tahun", () => {
    expect(formatDay(iso(2025, 12, 31), local(2026, 1, 1))).toBe("Kemarin");
  });
});

describe("formatShort", () => {
  test("hari ini menampilkan jam", () => {
    expect(formatShort(iso(2026, 3, 10, 9, 5), now)).toBe("09.05");
  });

  test("kemarin, termasuk 23.59 lawan 00.01", () => {
    expect(formatShort(iso(2026, 3, 9, 8, 0), now)).toBe("Kemarin");
    expect(formatShort(iso(2026, 3, 9, 23, 59), local(2026, 3, 10, 0, 1))).toBe("Kemarin");
  });

  test("tanggal lama", () => {
    expect(formatShort(iso(2026, 3, 8), now)).toBe("8 Mar");
    expect(formatShort(iso(2025, 12, 5), now)).toBe("5 Des");
  });
});
