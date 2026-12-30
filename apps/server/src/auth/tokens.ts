import { createHash, createHmac, randomBytes } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/** Siapa yang mengirim permintaan, dan dari perangkat mana. */
export interface Session {
  userId: string;
  deviceId: string;
}

const keyOf = (secret: string) => new TextEncoder().encode(secret);

export function signAccessToken(secret: string, { userId, deviceId }: Session) {
  return new SignJWT({ did: deviceId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(keyOf(secret));
}

/** `undefined` kalau token palsu, rusak, atau kedaluwarsa. */
export async function readAccessToken(secret: string, token: string): Promise<Session | undefined> {
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), { algorithms: ["HS256"] });
    const { sub, did } = payload;
    if (typeof sub === "string" && typeof did === "string") return { userId: sub, deviceId: did };
  } catch {
    // Dijawab sama dengan token yang isinya tidak lengkap.
  }
  return undefined;
}

export const createRefreshToken = () => randomBytes(32).toString("base64url");

/**
 * Token pengganti dihitung dari token lama, bukan diacak. Jadi kalau jawaban server hilang
 * karena sinyal putus, permintaan ulang dengan token lama mendapat pengganti yang sama.
 */
export const nextRefreshToken = (secret: string, token: string) =>
  createHmac("sha256", secret).update(`refresh:${token}`).digest("base64url");

export const hashRefreshToken = (token: string) => createHash("sha256").update(token).digest("hex");
