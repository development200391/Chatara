import {
  addMembersSchema,
  type Conversation,
  idSchema,
  lookupUserSchema,
  type MessagePage,
  matchContactsSchema,
  messagesQuerySchema,
  newReportSchema,
  openConversationSchema,
  type User,
  updateGroupSchema,
  updateMemberSchema,
} from "@chatara/shared";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import { type PrivateOptions, requireLogin } from "../auth/guard.ts";
import { reports, users } from "../db/schema.ts";
import { ApiError, idParamsSchema, parseInput } from "../errors.ts";
import { requirePhoto } from "../files/files.ts";
import type { FileStorage } from "../files/storage.ts";
import { enforceLimits } from "../rateLimit.ts";
import type { Realtime } from "../realtime.ts";
import { userColumns } from "../users.ts";
import { setBlocked } from "./blocks.ts";
import { conversationNotFound, findConversations, openDirect } from "./conversations.ts";
import {
  addMembers,
  createGroup,
  type GroupUpdate,
  removeMember,
  setRole,
  updateGroup,
} from "./groups.ts";
import { listMessages } from "./messages.ts";

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

const memberParamsSchema = idParamsSchema.extend({ userId: idSchema });

interface ChatOptions extends PrivateOptions {
  redis: Redis;
  realtime: Realtime;
  storage: FileStorage;
}

export async function chatRoutes(
  app: FastifyInstance,
  { db, jwtSecret, redis, realtime, storage }: ChatOptions,
) {
  requireLogin(app, db, jwtSecret);

  /** Menyiarkan perubahan grup, lalu mengembalikan grupnya menurut yang mengubah. */
  function announce(update: GroupUpdate, userId: string): Conversation {
    realtime.announceGroup(update);
    const conversation = update.views.get(userId);
    if (!conversation) throw conversationNotFound();
    return conversation;
  }

  // Dihitung per orang, supaya satu akun tidak bisa memasukkan banyak orang asing ke grup.
  const limitInvites = (userId: string, count: number) =>
    enforceLimits(redis, "menambah anggota grup", [
      { key: `invites:${userId}`, max: 1000, windowSeconds: DAY, cost: count },
    ]);

  app.post("/users/lookup", async (request): Promise<User> => {
    const { phone } = parseInput(lookupUserSchema, request.body);
    // Tanpa batas, siapa pun bisa mendata semua nomor yang memakai Chatara.
    await enforceLimits(redis, "mencari nomor", [
      { key: `lookup:${request.session.userId}`, max: 60, windowSeconds: HOUR },
    ]);

    const [user] = await db
      .select(userColumns)
      .from(users)
      .where(and(eq(users.phone, phone), isNull(users.deletedAt)));
    if (!user) throw new ApiError(404, "not_found", "Nomor ini belum memakai Chatara.");
    return user;
  });

  app.post("/contacts/match", async (request): Promise<User[]> => {
    const { phones } = parseInput(matchContactsSchema, request.body);
    const { userId } = request.session;
    // Dihitung per nomor. Longgar untuk buku kontak biasa, sempit untuk mendata semua nomor.
    await enforceLimits(redis, "mencari teman dari kontak", [
      { key: `contacts:${userId}`, max: 20_000, windowSeconds: DAY, cost: phones.length },
    ]);

    return db
      .select(userColumns)
      .from(users)
      .where(and(inArray(users.phone, phones), isNull(users.deletedAt), ne(users.id, userId)));
  });

  app.get(
    "/conversations",
    (request): Promise<Conversation[]> => findConversations(db, request.session.userId),
  );

  app.post("/conversations", async (request): Promise<Conversation> => {
    const input = parseInput(openConversationSchema, request.body);
    const { userId } = request.session;
    if (input.type === "direct") return openDirect(db, userId, input.userId);

    await limitInvites(userId, input.memberIds.length);
    return announce(await createGroup(db, request.session, input), userId);
  });

  app.patch("/conversations/:id", async (request): Promise<Conversation> => {
    const { id } = parseInput(idParamsSchema, request.params);
    const change = parseInput(updateGroupSchema, request.body);
    const { userId } = request.session;
    if (change.avatarKey) await requirePhoto(db, storage, userId, change.avatarKey);
    return announce(await updateGroup(db, request.session, id, change), userId);
  });

  app.post("/conversations/:id/members", async (request): Promise<Conversation> => {
    const { id } = parseInput(idParamsSchema, request.params);
    const { userIds } = parseInput(addMembersSchema, request.body);
    await limitInvites(request.session.userId, userIds.length);
    return announce(await addMembers(db, request.session, id, userIds), request.session.userId);
  });

  app.patch("/conversations/:id/members/:userId", async (request): Promise<Conversation> => {
    const { id, userId } = parseInput(memberParamsSchema, request.params);
    const { role } = parseInput(updateMemberSchema, request.body);
    return announce(await setRole(db, request.session, id, userId, role), request.session.userId);
  });

  // Dengan ID sendiri berarti keluar dari grup.
  app.delete("/conversations/:id/members/:userId", async (request): Promise<Conversation> => {
    const { id, userId } = parseInput(memberParamsSchema, request.params);
    return announce(await removeMember(db, request.session, id, userId), request.session.userId);
  });

  const changeBlock =
    (isBlocked: boolean) =>
    async (request: FastifyRequest): Promise<Conversation> => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { userId } = request.session;
      const conversation = await setBlocked(db, userId, id, isBlocked);
      await realtime.announceBlock(userId, id, conversation);
      return conversation;
    };
  app.put("/blocks/:id", changeBlock(true));
  app.delete("/blocks/:id", changeBlock(false));

  app.post("/reports", async (request, reply) => {
    const { userId, reason } = parseInput(newReportSchema, request.body);
    const { userId: reporterId } = request.session;
    await enforceLimits(redis, "melapor", [
      { key: `reports:${reporterId}`, max: 20, windowSeconds: DAY },
    ]);
    // Yang sudah menghapus akunnya tetap bisa dilaporkan.
    if (userId === reporterId || (await db.$count(users, eq(users.id, userId))) === 0) {
      throw new ApiError(404, "not_found", "Pengguna tidak ditemukan.");
    }
    await db.insert(reports).values({ reporterId, reportedId: userId, reason });
    return reply.code(204).send();
  });

  app.get("/conversations/:id/messages", async (request): Promise<MessagePage> => {
    const { id } = parseInput(idParamsSchema, request.params);
    const query = parseInput(messagesQuerySchema, request.query);
    return listMessages(db, request.session.userId, id, query);
  });
}
