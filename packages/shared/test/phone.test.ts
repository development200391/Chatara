import { expect, test } from "vitest";
import { formatPhone, normalizePhone } from "../src/index.ts";

test("semua cara menulis nomor Indonesia jadi format internasional", () => {
  const inputs = [
    "0812 3456 7890",
    "812-3456-7890",
    "62 812 3456 7890",
    "+62 812 3456 7890",
    "+62 0812 3456 7890",
    "0062 812 3456 7890",
  ];
  for (const input of inputs) expect(normalizePhone(input), input).toBe("+6281234567890");
});

test("nomor luar Indonesia tetap nomor luar", () => {
  expect(normalizePhone("+60 12-345 6789")).toBe("+60123456789");
  expect(normalizePhone("+81 90 1234 5678")).toBe("+819012345678");
});

test("menolak yang bukan nomor HP", () => {
  for (const input of ["", "abc", "0812", "0212345678"]) {
    expect(normalizePhone(input), input).toBeUndefined();
  }
});

test("menampilkan nomor Indonesia berkelompok, nomor luar apa adanya", () => {
  expect(formatPhone("+6281234567890")).toBe("+62 812-3456-7890");
  expect(formatPhone("+60123456789")).toBe("+60123456789");
});
