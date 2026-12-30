import { createHash } from "node:crypto";
import { loginResultSchema } from "@chatara/shared";
import { eq } from "drizzle-orm";
import { jwtVerify } from "jose";
import { describe, expect, test } from "vitest";
import { devices } from "../src/db/schema.ts";
import {
  askCode,
  codes,
  database,
  expectError,
  hasServices,
  newIp,
  newPhone,
  post,
  redis,
  secret,
  useLogin,
  verify,
} from "./login.ts";

describe.skipIf(!hasServices)("login dengan OTP", () => {
  useLogin();

  const wrongOf = (code: string) => (code === "000000" ? "111111" : "000000");
  const expectLimited = (response: Awaited<ReturnType<typeof post>>, max: number) => {
    expectError(response, 429, "rate_limited");
    const { retryAfter } = response.json();
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(max);
    expect(response.headers["retry-after"]).toBe(String(retryAfter));
  };

  test("minta kode: kode 6 angka dikirim lewat sendOtp, tidak ikut di jawaban", async () => {
    const phone = newPhone();
    const response = await post("otp", { phone });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ expiresIn: 300, resendIn: 60 });
    expect(codes.get(phone)).toMatch(/^\d{6}$/);
    expect(response.body).not.toContain(codes.get(phone));
  });

  test("Redis tidak menyimpan kode asli, dan kode berumur 5 menit", async () => {
    const phone = newPhone();
    const code = await askCode(phone);
    const saved = await redis.hgetall(`otp:code:${phone}`);
    expect(Object.values(saved)).not.toContain(code);
    const ttl = await redis.ttl(`otp:code:${phone}`);
    expect(ttl).toBeGreaterThan(290);
    expect(ttl).toBeLessThanOrEqual(300);
  });

  test("batas 1 kali per 60 detik untuk satu nomor", async () => {
    const phone = newPhone();
    expect((await post("otp", { phone })).statusCode).toBe(200);
    expectLimited(await post("otp", { phone }), 60);
  });

  test("batas 5 kali per jam untuk satu nomor", async () => {
    const phone = newPhone();
    for (let i = 0; i < 5; i++) await askCode(phone);
    await redis.del(`otp:resend:${phone}`);
    expectLimited(await post("otp", { phone }), 3600);
  });

  test("batas 30 kali per jam untuk satu IP", async () => {
    const ip = newIp();
    for (let i = 0; i < 30; i++) {
      expect((await post("otp", { phone: newPhone() }, ip)).statusCode).toBe(200);
    }
    expectLimited(await post("otp", { phone: newPhone() }, ip), 3600);
  });

  test("masuk pertama membuat pengguna, masuk lagi menambah perangkat", async () => {
    const phone = newPhone();
    const first = await verify(phone, await askCode(phone));
    const second = await verify(phone, await askCode(phone), "desktop");
    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    const a = loginResultSchema.parse(first.json());
    const b = loginResultSchema.parse(second.json());
    expect(a.user).toMatchObject({ phone, name: null });
    expect(b.user.id).toBe(a.user.id);
    expect(b.deviceId).not.toBe(a.deviceId);
    const rows = await database.db.select().from(devices).where(eq(devices.userId, a.user.id));
    expect(rows).toHaveLength(2);
  });

  test("android dan desktop: refresh token di badan, database hanya menyimpan hash", async () => {
    for (const platform of ["android", "desktop"]) {
      const phone = newPhone();
      const response = await verify(phone, await askCode(phone), platform);
      const { refreshToken, deviceId } = loginResultSchema.parse(response.json());
      expect(refreshToken).toBeTruthy();
      expect(response.headers["set-cookie"]).toBeUndefined();
      const [row] = await database.db.select().from(devices).where(eq(devices.id, deviceId));
      const hash = createHash("sha256")
        .update(refreshToken as string)
        .digest("hex");
      expect(row?.refreshTokenHash).toBe(hash);
      expect(JSON.stringify(row)).not.toContain(refreshToken);
    }
  });

  test("web: refresh token hanya di cookie yang aman", async () => {
    const phone = newPhone();
    const response = await verify(phone, await askCode(phone), "web");
    expect(response.statusCode).toBe(200);
    expect(response.json()).not.toHaveProperty("refreshToken");
    const cookie = response.cookies.find((c) => c.name === "chatara_refresh");
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
      path: "/v1/auth",
    });
    const [row] = await database.db
      .select()
      .from(devices)
      .where(eq(devices.id, response.json().deviceId));
    const hash = createHash("sha256")
      .update(cookie?.value as string)
      .digest("hex");
    expect(row?.refreshTokenHash).toBe(hash);
  });

  test("access token HS256, berisi pengguna dan perangkat, berlaku 15 menit", async () => {
    const phone = newPhone();
    const session = loginResultSchema.parse((await verify(phone, await askCode(phone))).json());
    const { payload, protectedHeader } = await jwtVerify(
      session.accessToken,
      new TextEncoder().encode(secret),
    );
    expect(protectedHeader.alg).toBe("HS256");
    expect(payload).toMatchObject({ sub: session.user.id, did: session.deviceId });
    expect((payload.exp as number) - (payload.iat as number)).toBe(900);
  });

  test("kode hanya bisa dipakai sekali", async () => {
    const phone = newPhone();
    const code = await askCode(phone);
    expect((await verify(phone, code)).statusCode).toBe(200);
    expectError(await verify(phone, code), 401, "otp_expired");
  });

  test("kode lama gagal setelah diganti kode baru", async () => {
    const phone = newPhone();
    const old = await askCode(phone);
    let next = await askCode(phone);
    while (next === old) next = await askCode(phone);
    expectError(await verify(phone, old), 401, "otp_wrong");
    expect((await verify(phone, next)).statusCode).toBe(200);
  });

  test("kode gagal setelah waktunya habis", async () => {
    const phone = newPhone();
    const code = await askCode(phone);
    await redis.pexpire(`otp:code:${phone}`, 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expectError(await verify(phone, code), 401, "otp_expired");
  });

  test("setelah 5 tebakan salah, kode yang benar pun ditolak", async () => {
    const phone = newPhone();
    const code = await askCode(phone);
    for (let i = 0; i < 5; i++) {
      expectError(await verify(phone, wrongOf(code)), 401, "otp_wrong");
    }
    expectError(await verify(phone, code), 401, "otp_expired");
  });

  test("20 tebakan salah bersamaan tetap mematikan kode", async () => {
    const phone = newPhone();
    const code = await askCode(phone);
    const all = await Promise.all(Array.from({ length: 20 }, () => verify(phone, wrongOf(code))));
    const errors = all.map((r) => r.json().error);
    expect(errors.filter((e) => e === "otp_wrong")).toHaveLength(5);
    expect(errors.filter((e) => e === "otp_expired")).toHaveLength(15);
    expectError(await verify(phone, code), 401, "otp_expired");
  });

  test("kode benar yang dikirim bersamaan hanya berhasil sekali", async () => {
    const phone = newPhone();
    const code = await askCode(phone);
    const all = await Promise.all(Array.from({ length: 10 }, () => verify(phone, code)));
    expect(all.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(all.filter((r) => r.statusCode === 401)).toHaveLength(9);
  });

  test("permintaan kode bersamaan hanya lolos sekali", async () => {
    const phone = newPhone();
    const all = await Promise.all(Array.from({ length: 10 }, () => post("otp", { phone })));
    expect(all.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(all.filter((r) => r.statusCode === 429)).toHaveLength(9);
  });

  test("data yang salah dijawab 400 invalid_request", async () => {
    const phone = newPhone();
    const device = { platform: "android", name: "HP" };
    const body = { phone, code: "123456", device };
    const wrong: [string, (object | string)?][] = [
      ["otp", { phone: "081234" }],
      ["otp", {}],
      ["otp"],
      ["otp", "{rusak"],
      ["verify", { ...body, phone: "abc" }],
      ["verify", { ...body, code: "12345" }],
      ["verify", { ...body, device: { ...device, platform: "ios" } }],
      ["verify", { ...body, device: { ...device, name: "  " } }],
      ["verify"],
      ["verify", "{rusak"],
    ];
    for (const [url, payload] of wrong)
      expectError(await post(url, payload), 400, "invalid_request");
  });
});
