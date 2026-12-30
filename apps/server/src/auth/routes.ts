import {
  type LoginResult,
  type OtpSent,
  refreshSchema,
  requestOtpSchema,
  type Tokens,
  verifyOtpSchema,
} from "@chatara/shared";
import cookie from "@fastify/cookie";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Database } from "../db/client.ts";
import { ApiError, parseInput } from "../errors.ts";
import { hit, type RateLimit } from "../rateLimit.ts";
import { unauthorized } from "./guard.ts";
import { issueOtp, OTP_TTL_SECONDS, verifyOtp } from "./otp.ts";
import { createSession, refreshSession, revokeSession, SESSION_TTL_SECONDS } from "./sessions.ts";
import { createRefreshToken, hashRefreshToken, signAccessToken } from "./tokens.ts";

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
  { db, redis, jwtSecret, sendOtp }: AuthOptions,
) {
  await app.register(cookie);

  app.post("/otp", async (request): Promise<OtpSent> => {
    const { phone } = parseInput(requestOtpSchema, request.body);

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

  app.post("/verify", async (request, reply): Promise<LoginResult> => {
    const { phone, code, device } = parseInput(verifyOtpSchema, request.body);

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
    const accessToken = await signAccessToken(jwtSecret, { userId: user.id, deviceId });

    if (device.platform !== "web") return { user, deviceId, accessToken, refreshToken };

    setRefreshCookie(reply, refreshToken);
    return { user, deviceId, accessToken };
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
    if (token) await revokeSession(db, jwtSecret, token);
    return reply.clearCookie(REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS).code(204).send();
  });
}
