// Persiapan bersama untuk tes yang butuh login, memakai database dan Redis lokal.
import { randomInt } from "node:crypto";
import { errorSchema } from "@chatara/shared";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect } from "vitest";
import { buildApp } from "../src/app.ts";
import { createDatabase } from "../src/db/client.ts";
import { users } from "../src/db/schema.ts";
import { createRedis } from "../src/redis.ts";

const { DATABASE_URL, REDIS_URL } = process.env;
export const hasServices = Boolean(DATABASE_URL && REDIS_URL);
export const secret = "rahasia-khusus-tes-minimal-32-karakter";

export let app: ReturnType<typeof buildApp>;
export let database: ReturnType<typeof createDatabase>;
export let redis: ReturnType<typeof createRedis>;
export const codes = new Map<string, string>();
const phones: string[] = [];
const ips: string[] = [];

/** Dipanggil di dalam `describe`: menyiapkan server, lalu membersihkan data buatan tes. */
export function useLogin() {
  beforeAll(async () => {
    database = createDatabase(DATABASE_URL as string);
    redis = createRedis(REDIS_URL as string);
    await new Promise((resolve) => redis.once("ready", resolve));
    app = buildApp({
      checks: { database: async () => {}, redis: async () => {} },
      auth: {
        db: database.db,
        redis,
        jwtSecret: secret,
        sendOtp: (phone, code) => {
          codes.set(phone, code);
        },
      },
    });
  });

  afterAll(async () => {
    if (phones.length) {
      await database.db.delete(users).where(inArray(users.phone, phones));
      const keys = phones.flatMap((p) => [`otp:code:${p}`, `otp:resend:${p}`, `otp:phone:${p}`]);
      await redis.del(...keys, ...ips.map((ip) => `otp:ip:${ip}`));
    }
    await app.close();
    redis.disconnect();
    await database.pool.end();
  });
}

export const newPhone = () => {
  const phone = `+62999${randomInt(1e8).toString().padStart(8, "0")}`;
  phones.push(phone);
  return phone;
};
export const newIp = () => {
  const ip = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;
  ips.push(ip);
  return ip;
};
export const post = (url: string, payload?: object | string, ip = newIp()) =>
  app.inject({
    method: "POST",
    url: `/v1/auth/${url}`,
    remoteAddress: ip,
    headers: typeof payload === "string" ? { "content-type": "application/json" } : {},
    ...(payload === undefined ? {} : { payload }),
  });
export const askCode = async (phone: string) => {
  await redis.del(`otp:resend:${phone}`);
  expect((await post("otp", { phone })).statusCode).toBe(200);
  return codes.get(phone) as string;
};
export const verify = (phone: string, code: string, platform = "android") =>
  post("verify", { phone, code, device: { platform, name: "HP tes" } });
export const expectError = (
  response: Awaited<ReturnType<typeof post>>,
  status: number,
  error: string,
) => {
  expect(response.statusCode).toBe(status);
  expect(errorSchema.parse(response.json()).error).toBe(error);
};
