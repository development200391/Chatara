import { type PushConfig, pushTargetSchema } from "@chatara/shared";
import { and, eq, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { type PrivateOptions, requireLogin } from "../auth/guard.ts";
import { devices } from "../db/schema.ts";
import { ApiError, parseInput } from "../errors.ts";
import { isPushService } from "./web.ts";

/** Notifikasi untuk perangkat yang sedang dipakai. */
export async function pushRoutes(
  app: FastifyInstance,
  { db, jwtSecret, webKey }: PrivateOptions & { webKey: string | null },
) {
  requireLogin(app, db, jwtSecret);

  app.get("/", async (): Promise<PushConfig> => ({ webKey }));

  app.put("/", async (request, reply) => {
    const target = parseInput(pushTargetSchema, request.body);
    if (!isPushService(target.endpoint)) {
      throw new ApiError(400, "invalid_request", "Notifikasi di browser ini belum didukung.");
    }
    const { deviceId } = request.session;
    const pushToken = JSON.stringify(target);
    await db.transaction(async (tx) => {
      // Browser yang sama bisa dipakai login ulang. Tanpa ini, notifikasi untuk akun yang lama
      // tetap muncul di sana.
      await tx
        .update(devices)
        .set({ pushToken: null })
        .where(and(eq(devices.pushToken, pushToken), ne(devices.id, deviceId)));
      await tx.update(devices).set({ pushToken }).where(eq(devices.id, deviceId));
    });
    return reply.code(204).send();
  });

  app.delete("/", async (request, reply) => {
    await db
      .update(devices)
      .set({ pushToken: null })
      .where(eq(devices.id, request.session.deviceId));
    return reply.code(204).send();
  });
}
