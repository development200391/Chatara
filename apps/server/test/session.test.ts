import { createHash, randomUUID } from "node:crypto";
import { errorSchema, loginResultSchema, tokensSchema, userSchema } from "@chatara/shared";
import { eq, sql } from "drizzle-orm";
import { decodeJwt, SignJWT } from "jose";
import { describe, expect, test } from "vitest";
import { devices } from "../src/db/schema.ts";
import {
  app,
  askCode,
  database,
  expectError,
  hasServices,
  newIp,
  newPhone,
  post,
  secret,
  useLogin,
  verify,
} from "./login.ts";

const COOKIE = "chatara_refresh";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

describe.skipIf(!hasServices)("sesi: refresh, logout, dan me", () => {
  useLogin();

  const login = async (platform = "android", phone = newPhone()) => {
    const response = await verify(phone, await askCode(phone), platform);
    expect(response.statusCode).toBe(200);
    const session = loginResultSchema.parse(response.json());
    const cookie = response.cookies.find((c) => c.name === COOKIE)?.value;
    return { ...session, phone, token: (session.refreshToken ?? cookie) as string };
  };
  const refresh = (refreshToken: string) => post("refresh", { refreshToken });
  const logout = (refreshToken: string) => post("logout", { refreshToken });
  const withCookie = (url: "refresh" | "logout", token: string) =>
    app.inject({
      method: "POST",
      url: `/v1/auth/${url}`,
      remoteAddress: newIp(),
      cookies: { [COOKIE]: token },
    });
  const rotate = async (token: string) => {
    const response = await refresh(token);
    expect(response.statusCode).toBe(200);
    return tokensSchema.parse(response.json()).refreshToken as string;
  };
  const me = (authorization?: string) =>
    app.inject({
      method: "GET",
      url: "/v1/me",
      remoteAddress: newIp(),
      headers: authorization === undefined ? {} : { authorization },
    });
  const deviceOf = async (id: string) => {
    const [row] = await database.db.select().from(devices).where(eq(devices.id, id));
    if (!row) throw new Error("perangkat tidak ada");
    return row;
  };
  const ageDevice = (id: string, days: number) =>
    database.db
      .update(devices)
      .set({ lastSeenAt: sql`now() - make_interval(days => ${days})` })
      .where(eq(devices.id, id));
  const sign = (sub: string, did: string, key = secret, exp: number | string = "15m") =>
    new SignJWT({ did })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(sub)
      .setExpirationTime(exp)
      .sign(new TextEncoder().encode(key));

  test("refresh lewat badan: token baru di badan, tanpa cookie, sub dan did tetap", async () => {
    const session = await login();
    const response = await refresh(session.token);
    expect(response.statusCode).toBe(200);
    expect(response.headers["set-cookie"]).toBeUndefined();
    const body = response.json();
    expect(Object.keys(body).sort()).toEqual(["accessToken", "refreshToken"]);
    expect(body.refreshToken).not.toBe(session.token);
    expect(decodeJwt(body.accessToken)).toMatchObject({
      sub: session.user.id,
      did: session.deviceId,
    });
    expect((await me(`Bearer ${body.accessToken}`)).statusCode).toBe(200);
    expect(await rotate(body.refreshToken)).not.toBe(body.refreshToken);
  });

  test("refresh lewat cookie: token baru hanya di cookie yang aman", async () => {
    const session = await login("web");
    let token = session.token;
    for (let i = 0; i < 2; i++) {
      const response = await withCookie("refresh", token);
      expect(response.statusCode).toBe(200);
      expect(Object.keys(response.json())).toEqual(["accessToken"]);
      expect(decodeJwt(response.json().accessToken)).toMatchObject({
        sub: session.user.id,
        did: session.deviceId,
      });
      const cookie = response.cookies.find((c) => c.name === COOKIE);
      expect(cookie).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: "Strict",
        path: "/v1/auth",
        maxAge: 30 * 24 * 60 * 60,
      });
      expect(cookie?.value).not.toBe(token);
      token = cookie?.value as string;
    }
  });

  test("jawaban hilang: token sebelumnya dapat pengganti yang sama, sesi tetap hidup", async () => {
    const { token } = await login();
    const next = await rotate(token);
    expect(await rotate(token)).toBe(next);
    expect(await rotate(token)).toBe(next);
    await rotate(next);
  });

  test("10 refresh bersamaan dengan satu token berhasil semua dengan pengganti sama", async () => {
    const { token } = await login();
    const all = await Promise.all(Array.from({ length: 10 }, () => refresh(token)));
    expect(all.map((r) => r.statusCode)).toEqual(Array(10).fill(200));
    const next = new Set(all.map((r) => r.json().refreshToken));
    expect(next.size).toBe(1);
    await rotate([...next][0]);
  });

  test("token dua generasi lalu ditolak, token sekarang tetap berlaku", async () => {
    const { token: first } = await login();
    const second = await rotate(first);
    const third = await rotate(second);
    expectError(await refresh(first), 401, "unauthorized");
    await rotate(third);
  });

  test("token tidak dikenal, tanpa token, atau badan kosong ditolak", async () => {
    for (const payload of [{ refreshToken: "tidak-dikenal" }, undefined, {}]) {
      expectError(await post("refresh", payload), 401, "unauthorized");
    }
    expectError(await withCookie("refresh", "tidak-dikenal"), 401, "unauthorized");
  });

  test("perangkat yang tidak dipakai lebih dari 30 hari ditolak", async () => {
    const session = await login();
    await ageDevice(session.deviceId, 31);
    expectError(await refresh(session.token), 401, "unauthorized");
  });

  test("di hari ke-29 masih berlaku, dan refresh memperbarui last_seen_at", async () => {
    const session = await login();
    await ageDevice(session.deviceId, 29);
    const before = (await deviceOf(session.deviceId)).lastSeenAt.getTime();
    await rotate(session.token);
    const after = (await deviceOf(session.deviceId)).lastSeenAt.getTime();
    expect(after - before).toBeGreaterThan(28 * 24 * 60 * 60 * 1000);
  });

  test("database hanya menyimpan hash token yang sedang berlaku", async () => {
    const session = await login();
    const next = await rotate(session.token);
    await rotate(session.token);
    const row = await deviceOf(session.deviceId);
    expect(row.refreshTokenHash).toBe(sha256(next));
    expect(JSON.stringify(row)).not.toContain(next);
    expect(JSON.stringify(row)).not.toContain(session.token);
  });

  test("logout lewat badan hanya mengeluarkan perangkat itu", async () => {
    const phone = newPhone();
    const one = await login("android", phone);
    const two = await login("desktop", phone);
    const response = await logout(one.token);
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
    expect((await deviceOf(one.deviceId)).revokedAt).not.toBeNull();
    expect((await deviceOf(two.deviceId)).revokedAt).toBeNull();
    expectError(await refresh(one.token), 401, "unauthorized");
    expectError(await me(`Bearer ${one.accessToken}`), 401, "unauthorized");
    expect((await me(`Bearer ${two.accessToken}`)).statusCode).toBe(200);
    await rotate(two.token);
  });

  test("logout lewat cookie mencabut sesi dan menghapus cookie", async () => {
    const session = await login("web");
    const response = await withCookie("logout", session.token);
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
    const cookie = response.cookies.find((c) => c.name === COOKIE);
    expect(cookie).toMatchObject({ value: "", path: "/v1/auth" });
    expect(cookie?.expires?.getTime()).toBeLessThan(Date.now());
    expect((await deviceOf(session.deviceId)).revokedAt).not.toBeNull();
    expectError(await withCookie("refresh", session.token), 401, "unauthorized");
    expectError(await me(`Bearer ${session.accessToken}`), 401, "unauthorized");
  });

  test("logout tanpa token atau dengan token tak dikenal tetap 204", async () => {
    for (const payload of [undefined, {}, { refreshToken: "tidak-dikenal" }]) {
      const response = await post("logout", payload);
      expect(response.statusCode).toBe(204);
      expect(response.body).toBe("");
    }
    expect((await withCookie("logout", "tidak-dikenal")).statusCode).toBe(204);
  });

  test("me: access token yang sah mendapat data pengguna, tanpa kolom lain", async () => {
    const session = await login();
    const response = await me(`Bearer ${session.accessToken}`);
    expect(response.statusCode).toBe(200);
    expect(userSchema.strict().parse(response.json())).toEqual(session.user);
  });

  test("me: semua token yang tidak sah dijawab 401", async () => {
    const one = await login();
    const two = await login();
    const gone = await login();
    await logout(gone.token);
    const { id } = one.user;
    const past = Math.floor(Date.now() / 1000) - 60;
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${part({ alg: "none" })}.${part({ sub: id, did: one.deviceId, exp: past + 900 })}.`;

    // Pembanding: token buatan tes yang benar memang diterima.
    expect((await me(`Bearer ${await sign(id, one.deviceId)}`)).statusCode).toBe(200);

    const wrong = {
      "tanpa header": undefined,
      "skema salah": `Basic ${one.accessToken}`,
      "tanpa skema": one.accessToken,
      sampah: "Bearer sampah",
      "rahasia lain": `Bearer ${await sign(id, one.deviceId, "rahasia-lain-yang-juga-32-karakter!!")}`,
      kedaluwarsa: `Bearer ${await sign(id, one.deviceId, secret, past)}`,
      "alg none": `Bearer ${unsigned}`,
      "perangkat dicabut": `Bearer ${gone.accessToken}`,
      "perangkat milik orang lain": `Bearer ${await sign(id, two.deviceId)}`,
      "perangkat tidak ada": `Bearer ${await sign(id, randomUUID())}`,
    };
    for (const [name, header] of Object.entries(wrong)) {
      const response = await me(header);
      expect(response.statusCode, name).toBe(401);
      expect(errorSchema.parse(response.json()).error, name).toBe("unauthorized");
    }
  });

  const patchMe = (payload?: object, accessToken?: string) =>
    app.inject({
      method: "PATCH",
      url: "/v1/me",
      remoteAddress: newIp(),
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
      ...(payload === undefined ? {} : { payload }),
    });
  const saved = async (payload: object, accessToken: string) => {
    const response = await patchMe(payload, accessToken);
    expect(response.statusCode).toBe(200);
    return userSchema.strict().parse(response.json());
  };
  const profileOf = async (accessToken: string) =>
    userSchema.parse((await me(`Bearer ${accessToken}`)).json());

  test("ubah profil: nama dan info berubah, jawabannya pengguna lengkap", async () => {
    const { user, accessToken } = await login();
    const expected = { ...user, name: "Budi", about: "Lagi di jalan" };
    expect(await saved({ name: "Budi", about: "Lagi di jalan" }, accessToken)).toEqual(expected);
    expect(await profileOf(accessToken)).toEqual(expected);
  });

  test("ubah profil: kolom yang tidak dikirim tetap, about null menghapus", async () => {
    const { accessToken } = await login();
    await saved({ name: "Budi", about: "Sibuk" }, accessToken);
    expect(await saved({ name: "Ani" }, accessToken)).toMatchObject({
      name: "Ani",
      about: "Sibuk",
    });
    expect(await saved({ about: "Santai" }, accessToken)).toMatchObject({
      name: "Ani",
      about: "Santai",
    });
    expect(await saved({ about: null }, accessToken)).toMatchObject({ name: "Ani", about: null });
  });

  test("ubah profil: spasi di pinggir dibuang, batas panjang diterima", async () => {
    const { accessToken } = await login();
    expect(await saved({ name: "  Budi  ", about: "  Halo  " }, accessToken)).toMatchObject({
      name: "Budi",
      about: "Halo",
    });
    const full = { name: "a".repeat(50), about: "b".repeat(140) };
    expect(await saved(full, accessToken)).toMatchObject(full);
  });

  test("ubah profil: isian yang salah dijawab 400 tanpa mengubah apa pun", async () => {
    const { accessToken } = await login();
    const before = await saved({ name: "Budi", about: "Sibuk" }, accessToken);
    const wrong = [
      {},
      undefined,
      { name: "" },
      { name: "   " },
      { name: "a".repeat(51) },
      { about: "b".repeat(141) },
      { name: null },
    ];
    for (const payload of wrong) {
      expectError(await patchMe(payload, accessToken), 400, "invalid_request");
    }
    expect(await profileOf(accessToken)).toEqual(before);
  });

  test("ubah profil: kolom lain seperti phone atau id tidak pernah berubah", async () => {
    const { user, accessToken } = await login();
    const other = { id: randomUUID(), phone: newPhone(), avatarKey: "x" };
    expectError(await patchMe(other, accessToken), 400, "invalid_request");
    expect(await profileOf(accessToken)).toEqual(user);
    expect(await saved({ ...other, name: "Budi" }, accessToken)).toEqual({ ...user, name: "Budi" });
  });

  test("ubah profil: tanpa login 401, pengguna lain tidak terpengaruh", async () => {
    const one = await login();
    const two = await login();
    expectError(await patchMe({ name: "Budi" }), 401, "unauthorized");
    await saved({ name: "Budi" }, one.accessToken);
    expect(await profileOf(two.accessToken)).toEqual(two.user);
  });
});
