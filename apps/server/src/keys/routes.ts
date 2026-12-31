import {
  addPrekeysSchema,
  type ClaimedPrekeys,
  claimPrekeysSchema,
  clearInboxSchema,
  findBackupsSchema,
  type InboxItem,
  type KeyBackup,
  type KeyStatus,
  type Roster,
  registerKeysSchema,
  saveBackupsSchema,
  sendEnvelopesSchema,
} from "@chatara/shared";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { type PrivateOptions, requireLogin } from "../auth/guard.ts";
import { idParamsSchema, parseInput } from "../errors.ts";
import { enforceLimits } from "../rateLimit.ts";
import type { Realtime } from "../realtime.ts";
import {
  addPrekeys,
  claimPrekeys,
  clearInbox,
  findBackups,
  findInbox,
  findKeyStatus,
  findRoster,
  registerKeys,
  saveBackups,
  saveEnvelopes,
} from "./keys.ts";

const DAY = 24 * 60 * 60;

/** Kunci enkripsi. Server hanya menyimpan bagian publiknya dan meneruskan kiriman terkunci. */
export async function keyRoutes(
  app: FastifyInstance,
  { db, jwtSecret, redis, realtime }: PrivateOptions & { redis: Redis; realtime: Realtime },
) {
  requireLogin(app, db, jwtSecret);

  app.get("/keys", ({ session }): Promise<KeyStatus> => findKeyStatus(db, session));

  app.put("/keys", async (request, reply) => {
    const keys = parseInput(registerKeysSchema, request.body);
    const { session } = request;
    if (keys.isReset) {
      await enforceLimits(redis, "mengganti kunci akun", [
        { key: `key-reset:${session.userId}`, max: 5, windowSeconds: DAY },
      ]);
    }
    for (const id of await registerKeys(db, session, keys)) realtime.disconnectDevice(id);
    return reply.code(204).send();
  });

  app.post("/keys/prekeys", async (request, reply) => {
    await addPrekeys(db, request.session.deviceId, parseInput(addPrekeysSchema, request.body));
    return reply.code(204).send();
  });

  app.get("/keys/inbox", ({ session }): Promise<InboxItem[]> => findInbox(db, session.deviceId));

  // Dipisah dari pengambilannya, supaya kiriman tidak hilang kalau jaringannya putus.
  app.post("/keys/inbox/clear", async (request, reply) => {
    const { ids } = parseInput(clearInboxSchema, request.body);
    await clearInbox(db, request.session.deviceId, ids);
    return reply.code(204).send();
  });

  app.post("/keys/backups", async (request, reply) => {
    const { backups } = parseInput(saveBackupsSchema, request.body);
    const { userId } = request.session;
    await enforceLimits(redis, "menyimpan cadangan kunci", [
      { key: `backups:${userId}`, max: 50_000, windowSeconds: DAY, cost: backups.length },
    ]);
    await saveBackups(db, userId, backups);
    return reply.code(204).send();
  });

  // POST, karena daftarnya bisa terlalu panjang untuk alamat.
  app.post("/keys/backups/find", (request): Promise<KeyBackup[]> => {
    const { groups } = parseInput(findBackupsSchema, request.body);
    return findBackups(db, request.session.userId, groups);
  });

  app.get("/conversations/:id/devices", (request): Promise<Roster> => {
    const { id } = parseInput(idParamsSchema, request.params);
    return findRoster(db, request.session.userId, id);
  });

  app.post("/conversations/:id/prekeys", async (request): Promise<ClaimedPrekeys> => {
    const { id } = parseInput(idParamsSchema, request.params);
    const { deviceIds } = parseInput(claimPrekeysSchema, request.body);
    const { userId } = request.session;
    // Tanpa batas, satu orang bisa menghabiskan persediaan kunci semua temannya.
    await enforceLimits(redis, "meminta kunci", [
      { key: `prekeys:${userId}`, max: 10_000, windowSeconds: DAY, cost: deviceIds.length },
    ]);
    return claimPrekeys(db, userId, id, deviceIds);
  });

  app.post("/conversations/:id/envelopes", async (request, reply) => {
    const { id } = parseInput(idParamsSchema, request.params);
    const { envelopes } = parseInput(sendEnvelopesSchema, request.body);
    await enforceLimits(redis, "mengirim kunci", [
      {
        key: `envelopes:${request.session.userId}`,
        max: 50_000,
        windowSeconds: DAY,
        cost: envelopes.length,
      },
    ]);
    realtime.announceEnvelopes(await saveEnvelopes(db, request.session, id, envelopes));
    return reply.code(204).send();
  });
}
