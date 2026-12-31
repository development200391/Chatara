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

const s3 = {
  S3_ENDPOINT: "https://akun.r2.cloudflarestorage.com",
  S3_BUCKET: "chatara",
  S3_ACCESS_KEY: "kunci",
  S3_SECRET_KEY: "rahasia",
};

test("penyimpanan file bawaannya di folder sendiri, tanpa variabel S3", () => {
  const empty = { S3_ENDPOINT: "", S3_BUCKET: "", S3_ACCESS_KEY: "", S3_SECRET_KEY: "" };
  for (const source of [valid, { ...valid, ...empty }]) {
    expect(loadEnv(source)).toMatchObject({ STORAGE_DRIVER: "local", STORAGE_DIR: ".data/files" });
  }
});

test("STORAGE_DRIVER=s3 lengkap berhasil", () => {
  const env = loadEnv({ ...valid, ...s3, STORAGE_DRIVER: "s3" });
  expect(env).toMatchObject({ ...s3, STORAGE_DRIVER: "s3", S3_REGION: "us-east-1" });
});

test("STORAGE_DRIVER=s3 tanpa variabel S3 gagal", () => {
  const load = () => loadEnv({ ...valid, STORAGE_DRIVER: "s3" });
  for (const name of Object.keys(s3)) expect(load).toThrow(name);
});

test.each(Object.keys(s3))("S3 sebagian: menyebut %s yang kosong", (name) => {
  for (const value of [undefined, ""]) {
    const load = () => loadEnv({ ...valid, ...s3, STORAGE_DRIVER: "s3", [name]: value });
    expect(load).toThrow(`Pengaturan belum benar: ${name}.`);
  }
});

test("STORAGE_DRIVER dan S3_ENDPOINT yang salah ditolak", () => {
  expect(() => loadEnv({ ...valid, STORAGE_DRIVER: "ftp" })).toThrow(/STORAGE_DRIVER/);
  const wrong = { ...valid, ...s3, STORAGE_DRIVER: "s3", S3_ENDPOINT: "ftp://contoh" };
  expect(() => loadEnv(wrong)).toThrow(/S3_ENDPOINT/);
});

const turn = { TURN_URL: "turn:127.0.0.1:3478", TURN_SECRET: "a".repeat(32) };

test("TURN kosong berarti tanpa server TURN", () => {
  for (const source of [valid, { ...valid, TURN_URL: "", TURN_SECRET: "" }]) {
    const env = loadEnv(source);
    expect([env.TURN_URL, env.TURN_SECRET]).toEqual([undefined, undefined]);
  }
});

test("TURN_URL dipisah koma", () => {
  expect(loadEnv({ ...valid, ...turn }).TURN_URL).toEqual(["turn:127.0.0.1:3478"]);
  const two = "turn:a.id:3478,turns:a.id:5349?transport=tcp";
  expect(loadEnv({ ...valid, ...turn, TURN_URL: two }).TURN_URL).toEqual(two.split(","));
});

test.each(["TURN_URL", "TURN_SECRET"])("TURN harus diisi berdua: %s kosong", (name) => {
  const load = () => loadEnv({ ...valid, ...turn, [name]: "" });
  expect(load).toThrow(`Pengaturan belum benar: ${name}.`);
});

test("TURN_URL yang salah dan TURN_SECRET yang pendek ditolak", () => {
  for (const TURN_URL of ["stun:a.id", "a.id:3478", "turn:a.id, turn:b.id", "turn:a.id,"]) {
    expect(() => loadEnv({ ...valid, ...turn, TURN_URL })).toThrow(/TURN_URL/);
  }
  const short = { ...valid, ...turn, TURN_SECRET: "a".repeat(31) };
  expect(() => loadEnv(short)).toThrow(/TURN_SECRET/);
});

test("ALERT_URL, RELEASES_REPO, dan ANNOUNCEMENT boleh kosong", () => {
  const empty = { ALERT_URL: "", RELEASES_REPO: "", ANNOUNCEMENT: "" };
  for (const source of [valid, { ...valid, ...empty }]) {
    const env = loadEnv(source);
    expect([env.ALERT_URL, env.RELEASES_REPO, env.ANNOUNCEMENT]).toEqual(Array(3).fill(undefined));
  }
  const filled = {
    ALERT_URL: "https://ntfy.sh/topik",
    RELEASES_REPO: "pemilik/repo.nama-1",
    ANNOUNCEMENT: "a".repeat(300),
  };
  expect(loadEnv({ ...valid, ...filled })).toMatchObject(filled);
});

test.each([
  ["ALERT_URL", "ftp://contoh.id"],
  ["ALERT_URL", "bukan alamat"],
  ["RELEASES_REPO", "repo"],
  ["RELEASES_REPO", "a/b/c"],
  ["RELEASES_REPO", "https://github.com/a/b"],
  ["RELEASES_REPO", "a/b?x=1"],
  ["ANNOUNCEMENT", "a".repeat(301)],
])("%s yang salah ditolak: %s", (name, value) => {
  expect(() => loadEnv({ ...valid, [name]: value })).toThrow(`Pengaturan belum benar: ${name}.`);
});
