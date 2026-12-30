import { type PushConfig, pushTargetSchema } from "@chatara/shared";
import { and, eq, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { type PrivateOptions, requireLogin } from "../auth/guard.ts";
import { devices } from "../db/schema.ts";
import { ApiError, parseInput } from "../errors.ts";
import type { PushSenders } from "./send.ts";
import { isPushService } from "./web.ts";

/** Notifikasi untuk perangkat yang sedang dipakai. */
export async function pushRoutes(
  app: FastifyInstance,
  { db, jwtSecret, senders }: PrivateOptions & { senders: PushSenders },
) {
  requireLogin(app, db, jwtSecret);

  app.get(
    "/",
    async (): Promise<PushConfig> => ({
      webKey: senders.web?.key ?? null,
      android: senders.android !== undefined,
    }),
  );

  app.put("/", async (request, reply) => {
    const target = parseInput(pushTargetSchema, request.body);
    if (target.type === "web" && !isPushService(target.endpoint)) {
      throw new ApiError(400, "invalid_request", "Notifikasi di browser ini belum didukung.");
    }
    const { deviceId } = request.session;
    const pushToken = JSON.stringify(target);
    await db.transaction(async (tx) => {
      // Browser atau HP yang sama bisa dipakai login ulang. Tanpa ini, notifikasi untuk akun yang lama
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
