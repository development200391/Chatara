import type { Message, MessagePage, MessagesQuery, NewMessage } from "@chatara/shared";
import { and, asc, desc, eq, gt, isNull, lt, lte } from "drizzle-orm";
import type { Session } from "../auth/tokens.ts";
import type { Database } from "../db/client.ts";
import { conversationMembers, conversations, messages } from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { attachFile } from "../files/files.ts";
import { conversationNotFound } from "./conversations.ts";

const PAGE_SIZE = 50;

const idTaken = () => new ApiError(400, "invalid_request", "ID pesan sudah dipakai.");

export const messageColumns = {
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

export const toMessage = (row: MessageRow): Message => ({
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
export function saveMessage(
  db: Database,
  { userId, deviceId }: Session,
  { fileId, ...input }: NewMessage,
) {
  return db.transaction(async (tx): Promise<SavedMessage> => {
    // Baris percakapan dikunci sampai selesai, jadi pesan lain menunggu giliran
    // dan nomor urutnya tidak pernah kembar atau terlewat.
    const [conversation] = await tx
      .select({ lastSeq: conversations.lastSeq })
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
      .for("update");
    // Dibaca setelah kuncinya didapat, supaya yang baru saja dikeluarkan tidak ikut terbaca.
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
    if (!conversation || !memberIds.includes(userId)) throw conversationNotFound();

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
    if (fileId) await attachFile(tx, userId, fileId, input.id);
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
    .select({ joinedSeq: conversationMembers.joinedSeq, leftSeq: conversationMembers.leftSeq })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId),
      ),
    );
  if (!member) throw conversationNotFound();

  const rows = await db
    .select(messageColumns)
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        // Pesan sebelum bergabung dan setelah keluar tidak boleh dilihat.
        gt(messages.seq, Math.max(member.joinedSeq, after ?? 0)),
        member.leftSeq === null ? undefined : lte(messages.seq, member.leftSeq),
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
