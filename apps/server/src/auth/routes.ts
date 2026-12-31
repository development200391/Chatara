import {
  type ClaimedLink,
  claimLinkSchema,
  createLinkSchema,
  type Link,
  type LinkDevice,
  type LoginResult,
  type OtpSent,
  refreshSchema,
  requestOtpSchema,
  type Tokens,
  type User,
  verifyOtpSchema,
} from "@chatara/shared";
import cookie from "@fastify/cookie";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Database } from "../db/client.ts";
import { ApiError, parseInput } from "../errors.ts";
import { enforceLimits, type RateLimit } from "../rateLimit.ts";
import type { Realtime } from "../realtime.ts";
import { findUserById } from "../users.ts";
import { unauthorized } from "./guard.ts";
import { linkExpired } from "./linkRoutes.ts";
import { claimLink, createLink } from "./links.ts";
import { issueOtp, OTP_TTL_SECONDS, verifyOtp } from "./otp.ts";
import {
  addDevice,
  findOrCreateUser,
  isActive,
  refreshSession,
  revokeSession,
  SESSION_TTL_SECONDS,
} from "./sessions.ts";
import { createRefreshToken, hashToken, signAccessToken } from "./tokens.ts";

export const REFRESH_COOKIE = "chatara_refresh";
const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/v1/auth",
} as const;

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

// Satu layar cukup sekali setiap 3 menit. Sisanya untuk banyak orang di belakang satu alamat.
const linkLimits = (ip: string): RateLimit[] => [
  { key: `link:ip:${ip}`, max: 200, windowSeconds: HOUR },
];

const setRefreshCookie = (reply: FastifyReply, token: string) =>
  reply.setCookie(REFRESH_COOKIE, token, {
    ...REFRESH_COOKIE_OPTIONS,
    maxAge: SESSION_TTL_SECONDS,
  });

/** Web mengirim token refresh lewat cookie, aplikasi lain lewat isi permintaan. */
function readRefreshToken(request: FastifyRequest) {
  const cookieToken = request.cookies[REFRESH_COOKIE];
  const token = cookieToken ?? refreshSchema.safeParse(request.body).data?.refreshToken;
  return { token, fromCookie: cookieToken !== undefined };
}

export async function authRoutes(
  app: FastifyInstance,
  { db, redis, jwtSecret, sendOtp, realtime }: AuthOptions & { realtime: Realtime },
) {
  await app.register(cookie);

  /** Mencatat perangkat yang baru masuk, lalu memberinya token. */
  async function startSession(
    reply: FastifyReply,
    user: User,
    device: LinkDevice,
  ): Promise<LoginResult> {
    const refreshToken = createRefreshToken();
    const deviceId = await addDevice(db, {
      ...device,
      userId: user.id,
      refreshTokenHash: hashToken(refreshToken),
    });
    if (!deviceId) throw unauthorized();
    const accessToken = await signAccessToken(jwtSecret, { userId: user.id, deviceId });
    if (device.platform !== "web") return { user, deviceId, accessToken, refreshToken };

    setRefreshCookie(reply, refreshToken);
    return { user, deviceId, accessToken };
  }

  app.post("/otp", async (request): Promise<OtpSent> => {
    const { phone } = parseInput(requestOtpSchema, request.body);

    await enforceLimits(redis, "meminta kode", otpLimits(request.ip, phone));
    await sendOtp(phone, await issueOtp(redis, jwtSecret, phone));
    return { expiresIn: OTP_TTL_SECONDS, resendIn: RESEND_SECONDS };
  });

  app.post("/verify", async (request, reply): Promise<LoginResult> => {
    const { phone, code, device } = parseInput(verifyOtpSchema, request.body);

    const result = await verifyOtp(redis, jwtSecret, phone, code);
    if (result === "wrong") throw new ApiError(401, "otp_wrong", "Kode salah.");
    if (result === "expired") {
      throw new ApiError(401, "otp_expired", "Kode sudah tidak berlaku. Minta kode baru.");
    }

    return startSession(reply, await findOrCreateUser(db, phone), device);
  });

  app.post("/link", async (request): Promise<Link> => {
    const { device } = parseInput(createLinkSchema, request.body);
    await enforceLimits(redis, "meminta kode QR", linkLimits(request.ip));
    return createLink(redis, device);
  });

  // Ditanyakan berulang oleh layar yang menampilkan QR. 204 berarti belum disetujui.
  app.post("/link/claim", async (request, reply): Promise<ClaimedLink | undefined> => {
    const { code, secret } = parseInput(claimLinkSchema, request.body);
    const link = await claimLink(redis, code, secret);
    if (link === "waiting") return reply.code(204).send();
    // HP yang menyetujui bisa saja baru dikeluarkan, contohnya karena hilang.
    if (link === "expired" || !(await isActive(db, link.approvedBy))) throw linkExpired();
    const user = await findUserById(db, link.approvedBy.userId);
    if (!user) throw linkExpired();
    return { ...(await startSession(reply, user, link.device)), account: link.account };
  });

  app.post("/refresh", async (request, reply): Promise<Tokens> => {
    const { token, fromCookie } = readRefreshToken(request);
    const session = token ? await refreshSession(db, jwtSecret, token) : undefined;
    if (!session) throw unauthorized();

    const { refreshToken } = session;
    const accessToken = await signAccessToken(jwtSecret, session);
    if (!fromCookie) return { accessToken, refreshToken };

    setRefreshCookie(reply, refreshToken);
    return { accessToken };
  });

  // Token yang sudah tidak berlaku tetap dijawab berhasil, karena hasilnya sama: sudah keluar.
  app.post("/logout", async (request, reply) => {
    const { token } = readRefreshToken(request);
    const deviceId = token && (await revokeSession(db, jwtSecret, token));
    if (deviceId) realtime.disconnectDevice(deviceId);
    return reply.clearCookie(REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS).code(204).send();
  });
}
