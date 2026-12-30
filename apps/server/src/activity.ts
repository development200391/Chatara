import { and, eq, exists, inArray, isNull, notExists } from "drizzle-orm";
import type { Redis } from "ioredis";
import { notBlocked } from "./chat/blocks.ts";
import { directKeyOf } from "./chat/conversations.ts";
import type { Database } from "./db/client.ts";
import { conversationMembers, conversations, messages, users } from "./db/schema.ts";

const SEEN_SECONDS = 30 * 24 * 60 * 60;
const seenKey = (userId: string) => `seen:${userId}`;

export const markSeen = (redis: Redis, userId: string) =>
  redis.set(seenKey(userId), new Date().toISOString(), "EX", SEEN_SECONDS);

export const lastSeenOf = (redis: Redis, userId: string) => redis.get(seenKey(userId));

/**
 * Hanya untuk orang yang pernah dibalas di chat 1-on-1. Kalau tidak, siapa saja yang tahu nomor
 * seseorang bisa mengintai kapan ia online.
 */
export async function canSeeActivity(db: Database, viewerId: string, userId: string) {
  const replied = db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.conversationId, conversations.id), eq(messages.senderId, userId)));
  const hiding = db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, [viewerId, userId]), eq(users.showsActivity, false)));
  const [allowed] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.directKey, directKeyOf(viewerId, userId)),
        exists(replied),
        notExists(hiding),
        notBlocked(db, viewerId, userId),
      ),
    );
  return allowed !== undefined;
}

/** Siapa yang dikabari kalau `userId` sedang mengetik. Kosong kalau tidak boleh ada yang tahu. */
export async function findTypingAudience(db: Database, userId: string, conversationId: string) {
  const members = await db
    .select({ id: users.id })
    .from(conversationMembers)
    .innerJoin(users, eq(users.id, conversationMembers.userId))
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        isNull(conversationMembers.leftSeq),
        eq(users.showsActivity, true),
        notBlocked(db, userId, users.id),
      ),
    );
  const ids = members.map(({ id }) => id);
  return ids.includes(userId) ? ids.filter((id) => id !== userId) : [];
}
