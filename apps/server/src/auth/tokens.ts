import { createHash, randomBytes } from "node:crypto";
import { SignJWT } from "jose";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

export function signAccessToken(secret: string, userId: string, deviceId: string) {
  return new SignJWT({ did: deviceId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(new TextEncoder().encode(secret));
}

export const createRefreshToken = () => randomBytes(32).toString("base64url");

export const hashRefreshToken = (token: string) => createHash("sha256").update(token).digest("hex");
