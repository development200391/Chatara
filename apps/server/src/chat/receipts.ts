import type { Receipt } from "@chatara/shared";
import { and, eq, gt, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { conversationMembers, conversations, messages } from "../db/schema.ts";

/**
 * Mencatat pesan yang sudah diterima atau dibaca `userId`. Hasilnya siapa yang perlu dikabari:
 * pengirim pesan-pesannya saja, supaya grup besar tidak dibanjiri kabar.
 */
export async function saveReceipt(
  db: Database,
  userId: string,
  { conversationId, type, seq }: Receipt,
): Promise<{ seq: number; senderIds: string[] } | undefined> {
  const { lastDeliveredSeq, lastReadSeq, leftSeq } = conversationMembers;
  const column = type === "read" ? lastReadSeq : lastDeliveredSeq;
  // Tidak boleh mengaku sudah membaca pesan yang belum ada, atau yang dikirim setelah ia keluar.
  const next = sql`least(${seq}::bigint, coalesce(${leftSeq}, ${conversations.lastSeq}))`;
  const [changed] = await db
    .update(conversationMembers)
    .set({
      // Yang sudah dibaca pasti sudah diterima.
      lastDeliveredSeq: sql`greatest(${lastDeliveredSeq}, ${next})`,
      ...(type === "read" && { lastReadSeq: next }),
    })
    .from(conversations)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId),
        eq(conversations.id, conversationMembers.conversationId),
        lt(column, next),
      ),
    )
    .returning({
      before: sql<number>`old.${sql.identifier(column.name)}`,
      after: sql<number>`new.${sql.identifier(column.name)}`,
    });
  if (!changed) return undefined;

  const senders = await db
    .selectDistinct({ id: messages.senderId })
    .from(messages)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, messages.conversationId),
        eq(conversationMembers.userId, messages.senderId),
        // Yang sudah keluar tidak perlu tahu kegiatan anggota lain sesudahnya.
        isNull(leftSeq),
      ),
    )
    .where(
      and(
        eq(messages.conversationId, conversationId),
        gt(messages.seq, changed.before),
        lte(messages.seq, changed.after),
        ne(messages.senderId, userId),
      ),
    );
  return { seq: changed.after, senderIds: senders.map(({ id }) => id) };
}
