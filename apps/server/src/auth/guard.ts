import type { FastifyInstance } from "fastify";
import type { Database } from "../db/client.ts";
import { ApiError } from "../errors.ts";
import { isActive } from "./sessions.ts";
import { readAccessToken, type Session } from "./tokens.ts";

declare module "fastify" {
  interface FastifyRequest {
    /** Hanya terisi di alamat yang memakai `requireLogin`. */
    session: Session;
  }
}

/** Yang dibutuhkan semua kelompok alamat yang mewajibkan login. */
export interface PrivateOptions {
  db: Database;
  jwtSecret: string;
}

export const unauthorized = () =>
  new ApiError(401, "unauthorized", "Sesi sudah berakhir. Silakan masuk lagi.");

/**
 * Mewajibkan login untuk semua alamat di dalam `app` ini.
 * Perangkat dicek ke database setiap kali, supaya yang dikeluarkan langsung kehilangan akses.
 */
export function requireLogin(app: FastifyInstance, db: Database, jwtSecret: string) {
  app.addHook("onRequest", async (request) => {
    const [, token] = request.headers.authorization?.match(/^Bearer (\S+)$/i) ?? [];
    const session = token ? await readAccessToken(jwtSecret, token) : undefined;
    if (!session || !(await isActive(db, session))) throw unauthorized();
    request.session = session;
  });
}
