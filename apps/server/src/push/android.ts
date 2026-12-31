import { readFileSync } from "node:fs";
import { type CryptoKey, importPKCS8, SignJWT } from "jose";
import { z } from "zod";
import { type SendPush, ttlOf } from "./send.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const TIMEOUT_MS = 10_000;
/** Token diganti sedikit lebih awal, supaya tidak habis di tengah permintaan. */
const EARLY_MS = 5 * 60 * 1000;

const credentialsSchema = z.object({
  project_id: z.string().regex(/^[\w-]+$/),
  client_email: z.string(),
  private_key: z.string(),
});

const tokenSchema = z.object({ access_token: z.string(), expires_in: z.number() });

/** Kegagalan dari FCM. Token perangkat tidak pernah ikut di pesannya. */
class FcmError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "FcmError";
    this.statusCode = statusCode;
  }
}

/** Token akses Google dari kunci service account. Dipakai ulang sampai hampir habis. */
function createTokenSource(email: string, key: CryptoKey) {
  let current: Promise<string> | undefined;
  let expiresAt = 0;

  async function request() {
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(email)
      .setAudience(TOKEN_URL)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new FcmError(response.status, "Gagal meminta token akses dari Google");
    const token = tokenSchema.parse(await response.json());
    expiresAt = Date.now() + token.expires_in * 1000 - EARLY_MS;
    return token.access_token;
  }

  return () => {
    if (!current || Date.now() >= expiresAt) {
      expiresAt = Number.POSITIVE_INFINITY;
      current = request().catch((error) => {
        current = undefined;
        throw error;
      });
    }
    return current;
  };
}

/** `file` adalah kunci service account dari Firebase. Gagal di sini kalau isinya salah. */
export async function createAndroidPush(file: string): Promise<SendPush<"android">> {
  const credentials = credentialsSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  const key = await importPKCS8(credentials.private_key, "RS256");
  const accessToken = createTokenSource(credentials.client_email, key);
  const url = `https://fcm.googleapis.com/v1/projects/${credentials.project_id}/messages:send`;

  return async ({ token }, notice) => {
    const { conversationId, title, call } = notice;
    const message = {
      token,
      // Hanya data, tanpa `notification`. Yang menampilkannya aplikasi, juga saat sedang ditutup.
      data:
        call && call.state !== "missed"
          ? { conversationId, title, callId: call.id, callKind: call.kind, callState: call.state }
          : {
              conversationId,
              title,
              message: call ? "Panggilan tak terjawab" : "Pesan baru",
              // Setiap chat punya satu notifikasi.
              tag: conversationId,
              channelId: "chat",
              ...(call && { callId: call.id, callState: call.state }),
            },
      android: { priority: "HIGH", ttl: `${ttlOf(notice)}s` },
    };
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await accessToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ message }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return "sent";

    const answer = await response.text();
    // Aplikasinya sudah dihapus, tokennya sudah diganti, atau tokennya milik proyek Firebase lain.
    if (/"(UNREGISTERED|SENDER_ID_MISMATCH)"/.test(answer)) return "gone";
    throw new FcmError(response.status, "FCM menolak notifikasi");
  };
}
