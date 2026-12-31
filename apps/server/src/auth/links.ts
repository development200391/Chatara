import { randomBytes } from "node:crypto";
import {
  type Link,
  type LinkDevice,
  linkDeviceSchema,
  type SharedAccount,
  sharedAccountSchema,
} from "@chatara/shared";
import type { Redis } from "ioredis";
import { hashToken, type Session } from "./tokens.ts";

const LINK_TTL_SECONDS = 3 * 60;
/** Waktu untuk layar yang menampilkan QR, setelah disetujui di HP. */
const CLAIM_SECONDS = 60;

// Satu skrip untuk setiap langkah, supaya satu kode tidak bisa disetujui oleh dua akun
// dan tidak bisa dipakai masuk dua kali.
const APPROVE = `
if redis.call("EXISTS", KEYS[1]) == 0 then return 0 end
if redis.call("HSETNX", KEYS[1], "approvedBy", ARGV[1]) == 1 then
  redis.call("HSET", KEYS[1], "account", ARGV[3])
  redis.call("EXPIRE", KEYS[1], ARGV[2])
  return 1
end
return redis.call("HGET", KEYS[1], "approvedBy") == ARGV[1] and 1 or 0
`;

const CLAIM = `
local link = redis.call("HMGET", KEYS[1], "secret", "approvedBy", "device", "account")
if link[1] ~= ARGV[1] then return "expired" end
if not link[2] then return "waiting" end
redis.call("DEL", KEYS[1])
return {link[2], link[3], link[4]}
`;

const keyOf = (code: string) => `link:${code}`;

const readDevice = (json: string) => linkDeviceSchema.parse(JSON.parse(json));

/** Membuat permintaan masuk lewat QR. */
export async function createLink(redis: Redis, device: LinkDevice): Promise<Link> {
  const code = randomBytes(16).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  const key = keyOf(code);
  await redis
    .multi()
    .hset(key, { secret: hashToken(secret), device: JSON.stringify(device) })
    .expire(key, LINK_TTL_SECONDS)
    .exec();
  return { code, secret, expiresIn: LINK_TTL_SECONDS };
}

/** `undefined` kalau kodenya sudah tidak berlaku. */
export async function findLink(redis: Redis, code: string): Promise<LinkDevice | undefined> {
  const device = await redis.hget(keyOf(code), "device");
  return device ? readDevice(device) : undefined;
}

/**
 * Mengizinkan layar itu masuk ke akun ini, dan menitipkan kunci akun yang hanya bisa dibuka layar
 * itu. Hasilnya `false` kalau kodenya sudah tidak berlaku.
 */
export async function approveLink(
  redis: Redis,
  code: string,
  { userId, deviceId }: Session,
  account: SharedAccount,
): Promise<boolean> {
  const approvedBy = JSON.stringify({ userId, deviceId });
  const values = [approvedBy, CLAIM_SECONDS, JSON.stringify(account)];
  return (await redis.eval(APPROVE, 1, keyOf(code), ...values)) === 1;
}

export async function claimLink(redis: Redis, code: string, secret: string) {
  const result = await redis.eval(CLAIM, 1, keyOf(code), hashToken(secret));
  if (!Array.isArray(result)) return result as "waiting" | "expired";
  const [approvedBy, device, account] = result as [string, string, string];
  return {
    approvedBy: JSON.parse(approvedBy) as Session,
    device: readDevice(device),
    account: sharedAccountSchema.parse(JSON.parse(account)),
  };
}
