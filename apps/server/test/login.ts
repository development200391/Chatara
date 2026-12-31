// Persiapan bersama untuk tes yang butuh login, memakai database dan Redis lokal.
import { randomBytes, randomInt } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conversationSchema, errorSchema, loginResultSchema } from "@chatara/shared";
import { eq, inArray, or, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect } from "vitest";
import { buildApp } from "../src/app.ts";
import { createDatabase } from "../src/db/client.ts";
import {
  conversationMembers,
  conversations,
  devices,
  files,
  messages,
  reports,
  users,
} from "../src/db/schema.ts";
import { createLocalStorage } from "../src/files/localStorage.ts";
import type { FileStorage } from "../src/files/storage.ts";
import { findRoster } from "../src/keys/keys.ts";
import { createRedis } from "../src/redis.ts";

const { DATABASE_URL, REDIS_URL } = process.env;
export const hasServices = Boolean(DATABASE_URL && REDIS_URL);
export const COOKIE = "chatara_refresh";
export const secret = "rahasia-khusus-tes-minimal-32-karakter";

export let app: ReturnType<typeof buildApp>;
export let database: ReturnType<typeof createDatabase>;
export let redis: ReturnType<typeof createRedis>;
export let storage: FileStorage;
/** Folder sementara tempat `storage` menyimpan file. */
export let filesFolder: string;
export const codes = new Map<string, string>();
const phones: string[] = [];
const ips: string[] = [];

/** Dipanggil di dalam `describe`: menyiapkan server, lalu membersihkan data buatan tes. */
export function useLogin(
  push?: Parameters<typeof buildApp>[0]["push"],
  turn?: Parameters<typeof buildApp>[0]["turn"],
) {
  beforeAll(async () => {
    database = createDatabase(DATABASE_URL as string);
    redis = createRedis(REDIS_URL as string);
    await new Promise((resolve) => redis.once("ready", resolve));
    filesFolder = await mkdtemp(join(tmpdir(), "chatara-tes-"));
    storage = createLocalStorage(filesFolder, secret);
    app = buildApp({
      ...(push && { push }),
      turn,
      checks: { database: async () => {}, redis: async () => {} },
      auth: {
        db: database.db,
        redis,
        jwtSecret: secret,
        sendOtp: (phone, code) => {
          codes.set(phone, code);
        },
        storage,
      },
    });
  });

  afterAll(async () => {
    if (phones.length) {
      const own = await database.db
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.phone, phones));
      const ids = own.map((user) => user.id);
      // Pesan dan anggota ikut terhapus lewat cascade percakapan.
      const joined = database.db
        .select({ id: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(inArray(conversationMembers.userId, ids));
      await database.db.delete(conversations).where(inArray(conversations.id, joined));
      if (ids.length)
        await redis.del(
          ...ids.flatMap((id) =>
            [
              "lookup",
              "contacts",
              "invites",
              "uploads",
              "upload-bytes",
              "profile",
              "seen",
              "reports",
              "calls",
            ].map((key) => `${key}:${id}`),
          ),
        );
      // Foto profil menunjuk ke file, jadi dilepas dulu.
      await database.db.update(users).set({ avatarKey: null }).where(inArray(users.id, ids));
      await database.db.delete(files).where(inArray(files.ownerId, ids));
      // Laporan tidak ikut terhapus bersama penggunanya.
      await database.db
        .delete(reports)
        .where(or(inArray(reports.reporterId, ids), inArray(reports.reportedId, ids)));
      await database.db.delete(users).where(inArray(users.phone, phones));
      const keys = phones.flatMap((p) => [`otp:code:${p}`, `otp:resend:${p}`, `otp:phone:${p}`]);
      await redis.del(...keys, ...ips.map((ip) => `otp:ip:${ip}`));
    }
    await app.close();
    await rm(filesFolder, { recursive: true });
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
export const login = async (platform = "android", phone = newPhone()) => {
  const response = await verify(phone, await askCode(phone), platform);
  expect(response.statusCode).toBe(200);
  const session = loginResultSchema.parse(response.json());
  const cookie = response.cookies.find((c) => c.name === COOKIE)?.value;
  return { ...session, phone, token: (session.refreshToken ?? cookie) as string };
};
export const refresh = (refreshToken: string) => post("refresh", { refreshToken });
export const me = (authorization?: string) =>
  app.inject({
    method: "GET",
    url: "/v1/me",
    remoteAddress: newIp(),
    headers: authorization === undefined ? {} : { authorization },
  });
export const deviceOf = async (id: string) => {
  const [row] = await database.db.select().from(devices).where(eq(devices.id, id));
  if (!row) throw new Error("perangkat tidak ada");
  return row;
};
export const ageDevice = (id: string, days: number) =>
  database.db
    .update(devices)
    .set({ lastSeenAt: sql`now() - make_interval(days => ${days})` })
    .where(eq(devices.id, id));

export const call = (
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  accessToken?: string,
  payload?: object,
) =>
  app.inject({
    method,
    url,
    remoteAddress: newIp(),
    headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
    ...(payload === undefined ? {} : { payload }),
  });
export const openChat = async (accessToken: string, userId: string) => {
  const response = await call("POST", "/v1/conversations", accessToken, { type: "direct", userId });
  expect(response.statusCode).toBe(200);
  return conversationSchema.parse(response.json());
};
export const uuidv7 = () => {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x70, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
export const messagesIn = (conversationId: string) =>
  database.db.select().from(messages).where(eq(messages.conversationId, conversationId));
export const lastSeqOf = async (id: string) => {
  const [row] = await database.db.select().from(conversations).where(eq(conversations.id, id));
  return row?.lastSeq;
};
/** `version` daftar perangkat yang berlaku. Kosong kalau percakapannya tidak ada. */
export const rosterVersion = async (conversationId: string) => {
  const member = (
    await database.db
      .select()
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversationId))
  ).find((each) => each.leftSeq === null);
  if (!member) return "";
  return (await findRoster(database.db, member.userId, conversationId)).version;
};
/** Pesan seperti buatan aplikasi, memakai daftar perangkat yang berlaku saat ini. */
export const newMessage = async (conversationId: string, extra: object = {}) => ({
  id: uuidv7(),
  conversationId,
  kind: "text",
  enc: 1,
  payload: "halo",
  roster: await rosterVersion(conversationId),
  ...extra,
});
