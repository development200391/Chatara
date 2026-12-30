import { expect, test } from "vitest";
import {
  errorSchema,
  refreshSchema,
  requestOtpSchema,
  tokensSchema,
  verifyOtpSchema,
} from "../src/index.ts";

const valid = {
  phone: "+6281234567890",
  code: "012345",
  device: { platform: "android", name: "HP Budi" },
};

test("menerima data masuk yang benar", () => {
  expect(verifyOtpSchema.parse(valid)).toEqual(valid);
});

test("menolak nomor yang bukan format internasional", () => {
  for (const phone of ["081234567890", "+62 812 3456 7890", "abc", ""]) {
    expect(requestOtpSchema.safeParse({ phone }).success).toBe(false);
  }
});

test("menolak kode, platform, dan nama perangkat yang salah", () => {
  const wrong = [
    { ...valid, code: "12345" },
    { ...valid, code: "1234567" },
    { ...valid, code: "12a456" },
    { ...valid, device: { platform: "ios", name: "HP" } },
    { ...valid, device: { platform: "web", name: "   " } },
  ];
  for (const body of wrong) expect(verifyOtpSchema.safeParse(body).success).toBe(false);
});

test("menolak kode galat yang tidak dikenal", () => {
  expect(errorSchema.safeParse({ error: "lain", message: "x" }).success).toBe(false);
});

test("menolak token refresh kosong atau terlalu panjang", () => {
  for (const refreshToken of ["", "a".repeat(201)]) {
    expect(refreshSchema.safeParse({ refreshToken }).success).toBe(false);
  }
});

test("menerima jawaban token tanpa refresh token, untuk web", () => {
  expect(tokensSchema.parse({ accessToken: "a" })).toEqual({ accessToken: "a" });
});
