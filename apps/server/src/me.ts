import { type User, updateProfileSchema } from "@chatara/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { type PrivateOptions, requireLogin, unauthorized } from "./auth/guard.ts";
import { users } from "./db/schema.ts";
import { parseInput } from "./errors.ts";
import { requirePhoto } from "./files/files.ts";
import type { FileStorage } from "./files/storage.ts";
import { enforceLimits } from "./rateLimit.ts";
import type { Realtime } from "./realtime.ts";
import { findUserById, userColumns } from "./users.ts";

interface MeOptions extends PrivateOptions {
  redis: Redis;
  realtime: Realtime;
  storage: FileStorage;
}

export async function meRoutes(
  app: FastifyInstance,
  { db, jwtSecret, redis, realtime, storage }: MeOptions,
) {
  requireLogin(app, db, jwtSecret);

  app.get("/", async (request): Promise<User> => {
    const user = await findUserById(db, request.session.userId);
    if (!user) throw unauthorized();
    return user;
  });

  app.patch("/", async (request): Promise<User> => {
    const profile = parseInput(updateProfileSchema, request.body);
    const { userId } = request.session;
    // Setiap perubahan disiarkan ke semua teman chatnya.
    await enforceLimits(redis, "mengubah profil", [
      { key: `profile:${userId}`, max: 30, windowSeconds: 60 * 60 },
    ]);
    if (profile.avatarKey) await requirePhoto(db, storage, userId, profile.avatarKey);

    const [user] = await db
      .update(users)
      .set(profile)
      .where(eq(users.id, userId))
      .returning(userColumns);
    if (!user) throw unauthorized();
    // Sudah tersimpan. Yang tidak menerima siaran ini tahu saat menyambung lagi.
    realtime.announceUser(user).catch((error) => app.log.error(error));
    return user;
  });
}
