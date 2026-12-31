import { afterAll, describe, expect, test } from "vitest";
import { app, hasServices, newIp, newPhone, redis, useLogin } from "./login.ts";

describe.skipIf(!hasServices)("alamat di belakang proxy", () => {
  useLogin();
  const used: string[] = [];
  // Didaftarkan setelah `useLogin`, supaya jalan selagi Redis masih tersambung.
  afterAll(async () => {
    await redis.del(...used.map((ip) => `otp:ip:${ip}`));
  });

  const ip = () => {
    const address = newIp().replace(/^10\./, "198.");
    used.push(address);
    return address;
  };
  const ask = (remoteAddress: string, forwarded: string) =>
    app.inject({
      method: "POST",
      url: "/v1/auth/otp",
      remoteAddress,
      headers: { "x-forwarded-for": forwarded },
      payload: { phone: newPhone() },
    });
  const countOf = (address: string) => redis.exists(`otp:ip:${address}`);

  test.each(["127.0.0.1", "::1", "172.18.0.2", "10.1.2.3", "192.168.1.2"])(
    "proxy %s: batas dihitung per alamat pengguna",
    async (proxy) => {
      const [user, proxyKnown] = [ip(), await countOf(proxy)];
      expect((await ask(proxy, user)).statusCode).toBe(200);
      expect(await countOf(user)).toBe(1);
      expect(await countOf(proxy)).toBe(proxyKnown);
    },
  );

  test("dari alamat publik, x-forwarded-for diabaikan", async () => {
    const [direct, fake] = [ip(), ip()];
    expect((await ask(direct, fake)).statusCode).toBe(200);
    expect(await countOf(direct)).toBe(1);
    expect(await countOf(fake)).toBe(0);
  });

  test("alamat tambahan dari pengguna sendiri tidak dipercaya", async () => {
    const [real, fake] = [ip(), ip()];
    expect((await ask("127.0.0.1", `${fake}, ${real}`)).statusCode).toBe(200);
    expect(await countOf(real)).toBe(1);
    expect(await countOf(fake)).toBe(0);
  });

  test("batas 30 per jam berlaku untuk alamat pengguna, bukan proxy", async () => {
    const [busy, other] = [ip(), ip()];
    for (let i = 0; i < 30; i++) expect((await ask("127.0.0.1", busy)).statusCode).toBe(200);
    expect((await ask("127.0.0.1", busy)).statusCode).toBe(429);
    expect((await ask("127.0.0.1", other)).statusCode).toBe(200);
  });
});
