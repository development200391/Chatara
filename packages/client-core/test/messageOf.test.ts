import { expect, test } from "vitest";
import { ApiFailure, messageOf, ShownError } from "../src/api.ts";

test("messageOf: ShownError dan ApiFailure ditampilkan, yang lain tidak", () => {
  expect(messageOf(new ShownError("foto.jpg kosong."))).toBe("foto.jpg kosong.");
  expect(messageOf(new ApiFailure("rate_limited", "Tunggu dulu."))).toBe("Tunggu dulu.");
  for (const other of [new Error("rahasia"), "rahasia", undefined]) {
    expect(messageOf(other)).toBe("Terjadi kesalahan. Coba lagi.");
  }
});
