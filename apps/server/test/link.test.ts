import { createHash, randomBytes } from "node:crypto";
import { deviceListSchema, linkSchema, loginResultSchema } from "@chatara/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, test } from "vitest";
import { devices } from "../src/db/schema.ts";
import {
  COOKIE,
  call,
  database,
  deviceOf,
  expectError,
  hasServices,
  login,
  me,
  newIp,
  post,
  redis,
  useLogin,
} from "./login.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const randomCode = () => randomBytes(16).toString("base64url");
const randomKey = () => randomBytes(32).toString("base64").replace("=", "");
const newAccount = () => ({
  identityKey: randomKey(),
  message: { type: 0, body: randomBytes(48).toString("base64") },
});

describe.skipIf(!hasServices)("masuk di web lewat QR", () => {
  useLogin();

  const ips: string[] = [];
  const linkIp = () => {
    const ip = newIp();
    ips.push(ip);
    return ip;
  };
  afterEach(async () => {
    if (ips.length) await redis.del(...ips.splice(0).map((ip) => `link:ip:${ip}`));
  });

  const create = async (platform = "web") => {
    const device = { platform, name: "Layar tes" };
    const response = await post("link", { device }, linkIp());
    expect(response.statusCode).toBe(200);
    return linkSchema.parse(response.json());
  };
  const claim = ({ code, secret }: { code: string; secret: string }) =>
    post("link/claim", { code, secret });
  const look = (code: string, token?: string) => call("GET", `/v1/link/${code}`, token);
  const account = newAccount();
  const approve = (code: string, token?: string, body: object = account) =>
    call("POST", `/v1/link/${code}`, token, body);
  const devicesOf = (userId: string) =>
    database.db.select().from(devices).where(eq(devices.userId, userId));

  test("web: minta, tunggu, setujui, lalu masuk dengan cookie", async () => {
    const phone = await login();
    const link = await create();
    expect(link.expiresIn).toBe(180);

    const waiting = await claim(link);
    expect(waiting.statusCode).toBe(204);
    expect(waiting.body).toBe("");

    const seen = await look(link.code, phone.accessToken);
    expect(seen.statusCode).toBe(200);
    expect(seen.json()).toEqual({ platform: "web", name: "Layar tes" });
    expect((await approve(link.code, phone.accessToken)).statusCode).toBe(204);

    const response = await claim(link);
    expect(response.statusCode).toBe(200);
    expect(response.json()).not.toHaveProperty("refreshToken");
    const session = loginResultSchema.parse(response.json());
    expect(session.user).toEqual(phone.user);
    expect(session.deviceId).not.toBe(phone.deviceId);
    expect(response.json().account).toEqual(account);
    const cookie = response.cookies.find((c) => c.name === COOKIE);
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
      path: "/v1/auth",
    });
    const row = await deviceOf(session.deviceId);
    expect(row).toMatchObject({ platform: "web", name: "Layar tes", userId: phone.user.id });
    expect(row.refreshTokenHash).toBe(sha256(cookie?.value as string));

    expect((await me(`Bearer ${session.accessToken}`)).json()).toEqual(phone.user);
    const listed = await call("GET", "/v1/devices", session.accessToken);
    const list = deviceListSchema.parse(listed.json());
    expect(list).toHaveLength(2);
    expect(list.find((d) => d.current)).toMatchObject({ id: session.deviceId, platform: "web" });
  });

  test("desktop: token refresh di isi jawaban, tanpa cookie", async () => {
    const phone = await login();
    const link = await create("desktop");
    expect((await approve(link.code, phone.accessToken)).statusCode).toBe(204);
    const response = await claim(link);
    expect(response.statusCode).toBe(200);
    expect(response.headers["set-cookie"]).toBeUndefined();
    const session = loginResultSchema.parse(response.json());
    const row = await deviceOf(session.deviceId);
    expect(row.refreshTokenHash).toBe(sha256(session.refreshToken as string));
  });

  test("rahasia salah ditolak dan tidak menghabiskan kodenya", async () => {
    const phone = await login();
    const link = await create();
    const wrong = { code: link.code, secret: randomBytes(32).toString("base64url") };

    expectError(await claim(wrong), 404, "not_found");
    expect((await claim(link)).statusCode).toBe(204);
    expect((await approve(link.code, phone.accessToken)).statusCode).toBe(204);
    expectError(await claim(wrong), 404, "not_found");
    expect(await devicesOf(phone.user.id)).toHaveLength(1);
    expect((await claim(link)).statusCode).toBe(200);
  });

  test("kode hanya bisa dipakai masuk sekali", async () => {
    const phone = await login();
    const link = await create();
    await approve(link.code, phone.accessToken);
    expect((await claim(link)).statusCode).toBe(200);
    expectError(await claim(link), 404, "not_found");
    expectError(await approve(link.code, phone.accessToken), 404, "not_found");
  });

  test("10 claim serentak menghasilkan tepat satu sesi", async () => {
    const phone = await login();
    const link = await create();
    await approve(link.code, phone.accessToken);
    const all = await Promise.all(Array.from({ length: 10 }, () => claim(link)));
    expect(all.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(all.filter((r) => r.statusCode === 404)).toHaveLength(9);
    expect(await devicesOf(phone.user.id)).toHaveLength(2);
  });

  test("akun lain tidak bisa mengambil alih kode yang sudah disetujui", async () => {
    const [first, other] = [await login(), await login()];
    const link = await create();
    expect((await approve(link.code, first.accessToken)).statusCode).toBe(204);
    expect((await approve(link.code, first.accessToken)).statusCode).toBe(204);
    expectError(await approve(link.code, other.accessToken), 404, "not_found");
    const session = loginResultSchema.parse((await claim(link)).json());
    expect(session.user.id).toBe(first.user.id);
    expect(await devicesOf(other.user.id)).toHaveLength(1);
  });

  test("dua akun menyetujui serentak: tepat satu yang menang", async () => {
    const accounts = [await login(), await login()];
    for (let i = 0; i < 5; i++) {
      const link = await create();
      const all = await Promise.all(accounts.map((a) => approve(link.code, a.accessToken)));
      expect(all.map((r) => r.statusCode).sort()).toEqual([204, 404]);
      const winner = accounts[all.findIndex((r) => r.statusCode === 204)];
      const session = loginResultSchema.parse((await claim(link)).json());
      expect(session.user.id).toBe(winner?.user.id);
    }
  });

  test("kode kedaluwarsa ditolak di semua alamat", async () => {
    const phone = await login();
    const link = await create();
    await redis.del(`link:${link.code}`);
    expectError(await look(link.code, phone.accessToken), 404, "not_found");
    expectError(await approve(link.code, phone.accessToken), 404, "not_found");
    expectError(await claim(link), 404, "not_found");
    // Menyetujui kode yang sudah hilang tidak boleh membuatnya hidup lagi.
    expect(await redis.exists(`link:${link.code}`)).toBe(0);
  });

  test("Redis menyimpan hash rahasia, berumur 3 menit, lalu 1 menit setelah disetujui", async () => {
    const phone = await login();
    const link = await create();
    const key = `link:${link.code}`;
    const saved = await redis.hgetall(key);
    expect(saved.secret).toBe(sha256(link.secret));
    expect(JSON.stringify(saved)).not.toContain(link.secret);
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(170);
    expect(ttl).toBeLessThanOrEqual(180);

    await approve(link.code, phone.accessToken);
    const after = await redis.ttl(key);
    expect(after).toBeGreaterThan(50);
    expect(after).toBeLessThanOrEqual(60);
  });

  test("HP yang sudah dikeluarkan tidak bisa lagi memasukkan layar", async () => {
    const phone = await login();
    const other = await login("desktop", phone.phone);
    const link = await create();
    expect((await approve(link.code, phone.accessToken)).statusCode).toBe(204);
    const removed = await call("DELETE", `/v1/devices/${phone.deviceId}`, other.accessToken);
    expect(removed.statusCode).toBe(204);

    expectError(await claim(link), 404, "not_found");
    const rows = await devicesOf(phone.user.id);
    expect(rows.map((row) => row.platform).sort()).toEqual(["android", "desktop"]);
  });

  test("menyetujui ulang tidak memperpanjang umur kode", async () => {
    const phone = await login();
    const link = await create();
    expect((await approve(link.code, phone.accessToken)).statusCode).toBe(204);
    await redis.expire(`link:${link.code}`, 20);
    expect((await approve(link.code, phone.accessToken)).statusCode).toBe(204);
    const ttl = await redis.ttl(`link:${link.code}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(20);
  });

  test("melihat dan menyetujui wajib login", async () => {
    const link = await create();
    for (const token of [undefined, "bukan-token"]) {
      expectError(await look(link.code, token), 401, "unauthorized");
      expectError(await approve(link.code, token), 401, "unauthorized");
    }
    expect((await claim(link)).statusCode).toBe(204);
  });

  test("tanpa kunci akun atau isinya rusak: 400, dan kodenya tetap menunggu", async () => {
    const phone = await login();
    const link = await create();
    const url = `/v1/link/${link.code}`;
    expectError(await call("POST", url, phone.accessToken), 400, "invalid_request");
    for (const body of [
      {},
      { identityKey: account.identityKey },
      { message: account.message },
      { ...account, identityKey: "pendek" },
      { ...account, message: { type: 2, body: "isi" } },
      { ...account, message: { type: 0, body: "" } },
      { ...account, message: { type: 0, body: "x".repeat(8193) } },
    ]) {
      expectError(await approve(link.code, phone.accessToken, body), 400, "invalid_request");
    }
    expect((await claim(link)).statusCode).toBe(204);
  });

  test("persetujuan kedua tidak mengganti kunci akun yang dititipkan", async () => {
    const [first, other] = [await login(), await login()];
    const link = await create();
    expect((await approve(link.code, first.accessToken)).statusCode).toBe(204);
    expect((await approve(link.code, first.accessToken, newAccount())).statusCode).toBe(204);
    expectError(await approve(link.code, other.accessToken, newAccount()), 404, "not_found");
    const response = await claim(link);
    expect(response.json().account).toEqual(account);
    expect(response.json().user.id).toBe(first.user.id);
  });

  test("data yang salah dijawab 400 invalid_request", async () => {
    const phone = await login();
    for (const code of ["abc", `${randomCode()}a`, `${randomCode().slice(1)}.`]) {
      expectError(await look(code, phone.accessToken), 400, "invalid_request");
      expectError(await approve(code, phone.accessToken), 400, "invalid_request");
    }
    const secret = randomBytes(32).toString("base64url");
    const wrong: [string, object?][] = [
      ["link"],
      ["link", {}],
      ["link", { device: { platform: "web", name: "  " } }],
      ["link", { device: { platform: "ios", name: "HP" } }],
      ["link/claim", {}],
      ["link/claim", { code: "abc", secret }],
      ["link/claim", { code: randomCode(), secret: "pendek" }],
    ];
    for (const [url, payload] of wrong)
      expectError(await post(url, payload, linkIp()), 400, "invalid_request");
  });

  test("batas 200 permintaan kode per jam untuk satu IP", async () => {
    const ip = linkIp();
    const device = { platform: "web", name: "Layar tes" };
    await redis.set(`link:ip:${ip}`, 199, "EX", 3600);
    expect((await post("link", { device }, ip)).statusCode).toBe(200);
    const limited = await post("link", { device }, ip);
    expectError(limited, 429, "rate_limited");
    expect(limited.json().retryAfter).toBeLessThanOrEqual(3600);
    expect((await post("link", { device }, linkIp())).statusCode).toBe(200);
  });
});
