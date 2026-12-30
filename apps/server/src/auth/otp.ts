import { createHmac, randomInt } from "node:crypto";
import type { Redis } from "ioredis";

export const OTP_TTL_SECONDS = 5 * 60;
export const OTP_MAX_WRONG = 5;

// Satu skrip, supaya banyak tebakan yang datang bersamaan tetap terhitung semua
// dan satu kode tidak bisa dipakai dua kali.
const VERIFY = `
local saved = redis.call("HGET", KEYS[1], "code")
if not saved then return "expired" end
if saved == ARGV[1] then
  redis.call("DEL", KEYS[1])
  return "ok"
end
if redis.call("HINCRBY", KEYS[1], "wrong", 1) >= tonumber(ARGV[2]) then
  redis.call("DEL", KEYS[1])
end
return "wrong"
`;

const keyOf = (phone: string) => `otp:code:${phone}`;

// Kode 6 angka mudah ditebak dari hash biasa, jadi hash-nya memakai kunci rahasia.
const digest = (secret: string, phone: string, code: string) =>
  createHmac("sha256", secret).update(`otp:${phone}:${code}`).digest("hex");

/** Membuat kode baru. Kode sebelumnya untuk nomor yang sama langsung tidak berlaku. */
export async function issueOtp(redis: Redis, secret: string, phone: string): Promise<string> {
  const code = randomInt(1_000_000).toString().padStart(6, "0");
  const key = keyOf(phone);
  await redis
    .multi()
    .del(key)
    .hset(key, "code", digest(secret, phone, code))
    .expire(key, OTP_TTL_SECONDS)
    .exec();
  return code;
}

export async function verifyOtp(redis: Redis, secret: string, phone: string, code: string) {
  const hash = digest(secret, phone, code);
  const result = await redis.eval(VERIFY, 1, keyOf(phone), hash, OTP_MAX_WRONG);
  return result as "ok" | "wrong" | "expired";
}
