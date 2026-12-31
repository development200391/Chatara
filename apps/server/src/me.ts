import { type Privacy, privacySchema, type User, updateProfileSchema } from "@chatara/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import { deleteAccount } from "./account.ts";
import { type PrivateOptions, requireLogin, unauthorized } from "./auth/guard.ts";
import { users } from "./db/schema.ts";
import { parseInput } from "./errors.ts";
import { removeIfUnused, requirePhoto } from "./files/files.ts";
import type { FileStorage } from "./files/storage.ts";
import { enforceLimits } from "./rateLimit.ts";
import type { Realtime } from "./realtime.ts";
import { findUserById, isAccount, userColumns } from "./users.ts";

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

  // Setiap perubahan disiarkan ke orang lain.
  const limitChanges = ({ session }: FastifyRequest) =>
    enforceLimits(redis, "mengubah profil", [
      { key: `profile:${session.userId}`, max: 30, windowSeconds: 60 * 60 },
    ]);

  app.get("/", async (request): Promise<User> => {
    const user = await findUserById(db, request.session.userId);
    if (!user) throw unauthorized();
    return user;
  });

  app.patch("/", async (request): Promise<User> => {
    const profile = parseInput(updateProfileSchema, request.body);
    const { userId } = request.session;
    await limitChanges(request);
    if (profile.avatarKey) await requirePhoto(db, storage, userId, profile.avatarKey);

    const [user] = await db
      .update(users)
      .set(profile)
      .where(isAccount(userId))
      .returning(userColumns);
    if (!user) throw unauthorized();
    // Sudah tersimpan. Yang tidak menerima siaran ini tahu saat menyambung lagi.
    realtime.announceUser(user).catch((error) => app.log.error(error));
    return user;
  });

  app.delete("/", async ({ session }, reply) => {
    const { userId } = session;
    await realtime.endCalls(userId);
    const { user, updates, deviceIds, avatarKey } = await deleteAccount(db, session);

    // Akunnya sudah terhapus, jadi yang gagal di bawah ini tidak mengubah jawabannya.
    for (const id of deviceIds) realtime.disconnectDevice(id);
    for (const update of updates) realtime.announceGroup(update);
    const rest = [realtime.announceUser(user), realtime.hideActivity(userId)];
    if (avatarKey) rest.push(removeIfUnused(db, storage, avatarKey));
    for (const task of rest) task.catch((error) => app.log.error(error));
    return reply.code(204).send();
  });

  const privacyColumns = { showsActivity: users.showsActivity };

  app.get("/privacy", async ({ session }): Promise<Privacy> => {
    const [privacy] = await db.select(privacyColumns).from(users).where(isAccount(session.userId));
    if (!privacy) throw unauthorized();
    return privacy;
  });

  app.patch("/privacy", async (request): Promise<Privacy> => {
    const change = parseInput(privacySchema, request.body);
    const { userId } = request.session;
    await limitChanges(request);
    const [privacy] = await db
      .update(users)
      .set(change)
      .where(isAccount(userId))
      .returning(privacyColumns);
    if (!privacy) throw unauthorized();
    if (!privacy.showsActivity) await realtime.hideActivity(userId);
    return privacy;
  });
}
