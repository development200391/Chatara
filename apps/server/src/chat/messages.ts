import type { Message, MessagePage, MessagesQuery, NewMessage } from "@chatara/shared";
import { and, asc, desc, eq, gt, isNull, lt } from "drizzle-orm";
import type { Session } from "../auth/tokens.ts";
import type { Database } from "../db/client.ts";
import { conversationMembers, conversations, messages } from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { conversationNotFound, isMember } from "./conversations.ts";

const PAGE_SIZE = 50;

const idTaken = () => new ApiError(400, "invalid_request", "ID pesan sudah dipakai.");

const messageColumns = {
  id: messages.id,
  conversationId: messages.conversationId,
  seq: messages.seq,
  senderId: messages.senderId,
  kind: messages.kind,
  enc: messages.enc,
  payload: messages.payload,
  createdAt: messages.createdAt,
};

type MessageRow = Omit<Message, "createdAt"> & { createdAt: Date };

const toMessage = (row: MessageRow): Message => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

interface SavedMessage {
  message: Message;
  memberIds: string[];
  /** `false` kalau ini pengiriman ulang dari pesan yang sudah tersimpan. */
  isNew: boolean;
}

/**
 * Menyimpan pesan dan memberinya nomor urut. Pesan dengan ID yang sama hanya disimpan sekali,
 * dan pengiriman ulangnya dijawab dengan nomor urut yang sama.
 */
export function saveMessage(db: Database, { userId, deviceId }: Session, input: NewMessage) {
  return db.transaction(async (tx): Promise<SavedMessage> => {
    // Baris percakapan dikunci sampai selesai, jadi pesan lain menunggu giliran
    // dan nomor urutnya tidak pernah kembar atau terlewat.
    const [conversation] = await tx
      .select({ lastSeq: conversations.lastSeq })
      .from(conversations)
      .innerJoin(conversationMembers, eq(conversationMembers.conversationId, conversations.id))
      .where(and(eq(conversations.id, input.conversationId), isMember(userId)))
      .for("update", { of: conversations });
    if (!conversation) throw conversationNotFound();

    const members = await tx
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, input.conversationId),
          isNull(conversationMembers.leftSeq),
        ),
      );
    const memberIds = members.map((member) => member.userId);

    const [existing] = await tx
      .select(messageColumns)
      .from(messages)
      .where(eq(messages.id, input.id));
    if (existing) {
      if (existing.conversationId !== input.conversationId || existing.senderId !== userId) {
        throw idTaken();
      }
      return { message: toMessage(existing), memberIds, isNew: false };
    }

    const seq = conversation.lastSeq + 1;
    const [saved] = await tx
      .insert(messages)
      .values({ ...input, seq, senderId: userId, senderDeviceId: deviceId })
      // Bentrok di sini berarti ID yang sama sedang dikirim ke percakapan lain.
      .onConflictDoNothing({ target: messages.id })
      .returning(messageColumns);
    if (!saved) throw idTaken();
    await tx
      .update(conversations)
      .set({ lastSeq: seq })
      .where(eq(conversations.id, input.conversationId));

    return { message: toMessage(saved), memberIds, isNew: true };
  });
}

export async function listMessages(
  db: Database,
  userId: string,
  conversationId: string,
  { after, before }: MessagesQuery,
): Promise<MessagePage> {
  const [member] = await db
    .select({ joinedSeq: conversationMembers.joinedSeq })
    .from(conversationMembers)
    .where(and(eq(conversationMembers.conversationId, conversationId), isMember(userId)));
  if (!member) throw conversationNotFound();

  const rows = await db
    .select(messageColumns)
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        // Pesan sebelum bergabung tidak boleh dilihat.
        gt(messages.seq, Math.max(member.joinedSeq, after ?? 0)),
        before === undefined ? undefined : lt(messages.seq, before),
      ),
    )
    .orderBy(after === undefined ? desc(messages.seq) : asc(messages.seq))
    // Satu lebih banyak, untuk tahu apakah masih ada lagi.
    .limit(PAGE_SIZE + 1);

  const page = rows.slice(0, PAGE_SIZE).map(toMessage);
  if (after === undefined) page.reverse();
  return { messages: page, hasMore: rows.length > PAGE_SIZE };
}
