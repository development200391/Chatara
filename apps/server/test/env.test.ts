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

const vapid = {
  VAPID_PUBLIC_KEY: "publik",
  VAPID_PRIVATE_KEY: "rahasia",
  VAPID_SUBJECT: "mailto:tes@example.com",
};

test("VAPID kosong semua berarti Web Push mati", () => {
  const empty = { VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "" };
  for (const source of [valid, { ...valid, ...empty }]) {
    const env = loadEnv(source);
    expect([env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT]).toEqual(
      Array(3).fill(undefined),
    );
  }
  expect(loadEnv({ ...valid, ...vapid })).toMatchObject(vapid);
});

test.each(Object.keys(vapid))("VAPID sebagian: menyebut %s yang kosong", (name) => {
  for (const value of [undefined, ""]) {
    const load = () => loadEnv({ ...valid, ...vapid, [name]: value });
    expect(load).toThrow(`Pengaturan belum benar: ${name}.`);
  }
});

test("FCM_CREDENTIALS boleh kosong", () => {
  expect(loadEnv({ ...valid, FCM_CREDENTIALS: "" }).FCM_CREDENTIALS).toBeUndefined();
  expect(loadEnv({ ...valid, FCM_CREDENTIALS: "kunci.json" }).FCM_CREDENTIALS).toBe("kunci.json");
});
