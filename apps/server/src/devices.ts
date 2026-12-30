import type { Device } from "@chatara/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { type PrivateOptions, requireLogin } from "./auth/guard.ts";
import { isUsable } from "./auth/sessions.ts";
import { devices } from "./db/schema.ts";
import { ApiError, idParamsSchema, parseInput } from "./errors.ts";
import type { Realtime } from "./realtime.ts";

export async function deviceRoutes(
  app: FastifyInstance,
  { db, jwtSecret, realtime }: PrivateOptions & { realtime: Realtime },
) {
  requireLogin(app, db, jwtSecret);

  app.get("/", async (request): Promise<Device[]> => {
    const { userId, deviceId } = request.session;
    const rows = await db
      .select({
        id: devices.id,
        platform: devices.platform,
        name: devices.name,
        lastSeenAt: devices.lastSeenAt,
      })
      .from(devices)
      .where(and(eq(devices.userId, userId), isUsable()))
      .orderBy(desc(devices.lastSeenAt), devices.id);

    return rows.map((row) => ({
      ...row,
      lastSeenAt: row.lastSeenAt.toISOString(),
      current: row.id === deviceId,
    }));
  });

  // Perangkat yang sudah dikeluarkan tetap dijawab berhasil, supaya aman kalau dikirim dua kali.
  app.delete("/:id", async (request, reply) => {
    const { id } = parseInput(idParamsSchema, request.params);
    const revoked = await db
      .update(devices)
      .set({ revokedAt: sql`coalesce(${devices.revokedAt}, now())` })
      .where(and(eq(devices.id, id), eq(devices.userId, request.session.userId)))
      .returning({ id: devices.id });
    if (revoked.length === 0) throw new ApiError(404, "not_found", "Perangkat tidak ditemukan.");
    realtime.disconnectDevice(id);
    return reply.code(204).send();
  });
}
