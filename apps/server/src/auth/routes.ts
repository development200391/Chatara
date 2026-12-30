import {
  type OtpSent,
  requestOtpSchema,
  type Session,
  type User,
  verifyOtpSchema,
} from "@chatara/shared";
import cookie from "@fastify/cookie";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import type { Database } from "../db/client.ts";
import { devices, users } from "../db/schema.ts";
import { ApiError, parseBody } from "../errors.ts";
import { hit, type RateLimit } from "../rateLimit.ts";
import { issueOtp, OTP_TTL_SECONDS, verifyOtp } from "./otp.ts";
import { createRefreshToken, hashRefreshToken, signAccessToken } from "./tokens.ts";

export const REFRESH_COOKIE = "chatara_refresh";
const REFRESH_COOKIE_TTL_SECONDS = 30 * 24 * 60 * 60;

const RESEND_SECONDS = 60;
const HOUR = 60 * 60;

export type SendOtp = (phone: string, code: string) => void | Promise<void>;

export interface AuthOptions {
  db: Database;
  redis: Redis;
  jwtSecret: string;
  sendOtp: SendOtp;
}

// Di belakang proxy, request.ip adalah alamat proxy sampai `trustProxy` diatur di Fastify.
const otpLimits = (ip: string, phone: string): RateLimit[] => [
  { key: `otp:ip:${ip}`, max: 30, windowSeconds: HOUR },
  { key: `otp:resend:${phone}`, max: 1, windowSeconds: RESEND_SECONDS },
  { key: `otp:phone:${phone}`, max: 5, windowSeconds: HOUR },
];

export async function authRoutes(
  app: FastifyInstance,
  { db, redis, jwtSecret, sendOtp }: AuthOptions,
) {
  await app.register(cookie);

  app.post("/otp", async (request): Promise<OtpSent> => {
    const { phone } = parseBody(requestOtpSchema, request.body);

    for (const limit of otpLimits(request.ip, phone)) {
      const retryAfter = await hit(redis, limit);
      if (retryAfter > 0) {
        throw new ApiError(
          429,
          "rate_limited",
          `Terlalu sering meminta kode. Coba lagi dalam ${retryAfter} detik.`,
          retryAfter,
        );
      }
    }

    await sendOtp(phone, await issueOtp(redis, jwtSecret, phone));
    return { expiresIn: OTP_TTL_SECONDS, resendIn: RESEND_SECONDS };
  });

  app.post("/verify", async (request, reply): Promise<Session> => {
    const { phone, code, device } = parseBody(verifyOtpSchema, request.body);

    const result = await verifyOtp(redis, jwtSecret, phone, code);
    if (result === "wrong") throw new ApiError(401, "otp_wrong", "Kode salah.");
    if (result === "expired") {
      throw new ApiError(401, "otp_expired", "Kode sudah tidak berlaku. Minta kode baru.");
    }

    const refreshToken = createRefreshToken();
    const { user, deviceId } = await createSession(db, phone, {
      ...device,
      refreshTokenHash: hashRefreshToken(refreshToken),
    });
    const accessToken = await signAccessToken(jwtSecret, user.id, deviceId);

    if (device.platform !== "web") return { user, deviceId, accessToken, refreshToken };

    reply.setCookie(REFRESH_COOKIE, refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/v1/auth",
      maxAge: REFRESH_COOKIE_TTL_SECONDS,
    });
    return { user, deviceId, accessToken };
  });
}

type NewDevice = Omit<typeof devices.$inferInsert, "userId">;

/** Masuk ke akun dengan nomor ini, atau membuatnya kalau belum ada, lalu mencatat perangkatnya. */
function createSession(db: Database, phone: string, device: NewDevice) {
  return db.transaction(async (tx): Promise<{ user: User; deviceId: string }> => {
    const [user] = await tx
      .insert(users)
      .values({ phone })
      // Mengisi nilai yang sama, supaya baris yang sudah ada ikut dikembalikan.
      .onConflictDoUpdate({ target: users.phone, set: { phone: sql`excluded.phone` } })
      .returning({
        id: users.id,
        phone: users.phone,
        name: users.name,
        about: users.about,
        avatarKey: users.avatarKey,
      });
    if (!user) throw new Error("Pengguna gagal disimpan");

    const [saved] = await tx
      .insert(devices)
      .values({ ...device, userId: user.id })
      .returning({ id: devices.id });
    if (!saved) throw new Error("Perangkat gagal disimpan");

    return { user, deviceId: saved.id };
  });
}
