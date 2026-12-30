import { expect, test } from "vitest";
import { loadEnv } from "../src/env.ts";

const valid = {
  DATABASE_URL: "postgresql://a:b@127.0.0.1:5433/chatara",
  REDIS_URL: "redis://127.0.0.1:6380",
  JWT_SECRET: "rahasia-khusus-tes-minimal-32-karakter",
};

test("memakai nilai bawaan untuk HOST dan PORT", () => {
  expect(loadEnv(valid)).toMatchObject({ HOST: "127.0.0.1", PORT: 4000 });
});

test("menyebut nama variabel yang belum diisi", () => {
  expect(() => loadEnv({ ...valid, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
});

test("JWT_SECRET wajib diisi dan minimal 32 karakter", () => {
  expect(() => loadEnv({ ...valid, JWT_SECRET: undefined })).toThrow(/JWT_SECRET/);
  expect(() => loadEnv({ ...valid, JWT_SECRET: "a".repeat(31) })).toThrow(/JWT_SECRET/);
  expect(loadEnv({ ...valid, JWT_SECRET: "a".repeat(32) }).JWT_SECRET).toHaveLength(32);
});

test("OTP_PROVIDER bawaannya console dan menolak nilai lain", () => {
  expect(loadEnv(valid).OTP_PROVIDER).toBe("console");
  expect(() => loadEnv({ ...valid, OTP_PROVIDER: "sms" })).toThrow(/OTP_PROVIDER/);
});
