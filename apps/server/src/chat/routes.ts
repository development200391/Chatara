import {
  type Conversation,
  lookupUserSchema,
  type MessagePage,
  matchContactsSchema,
  messagesQuerySchema,
  openConversationSchema,
  type User,
} from "@chatara/shared";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { type PrivateOptions, requireLogin } from "../auth/guard.ts";
import { users } from "../db/schema.ts";
import { ApiError, idParamsSchema, parseInput } from "../errors.ts";
import { enforceLimits } from "../rateLimit.ts";
import { userColumns } from "../users.ts";
import { findConversations, openDirect } from "./conversations.ts";
import { listMessages } from "./messages.ts";

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

export async function chatRoutes(
  app: FastifyInstance,
  { db, jwtSecret, redis }: PrivateOptions & { redis: Redis },
) {
  requireLogin(app, db, jwtSecret);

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
    const { userId } = parseInput(openConversationSchema, request.body);
    return openDirect(db, request.session.userId, userId);
  });

  app.get("/conversations/:id/messages", async (request): Promise<MessagePage> => {
    const { id } = parseInput(idParamsSchema, request.params);
    const query = parseInput(messagesQuerySchema, request.query);
    return listMessages(db, request.session.userId, id, query);
  });
}
