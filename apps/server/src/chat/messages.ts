import {
  isChangeKind,
  type Message,
  type MessagePage,
  type MessagesQuery,
  type NewMessage,
} from "@chatara/shared";
import { and, asc, desc, eq, gt, isNull, lt, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Session } from "../auth/tokens.ts";
import type { Database, Transaction } from "../db/client.ts";
import { conversationMembers, conversations, messages } from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { attachFile, detachFile } from "../files/files.ts";
import { findRoster } from "../keys/keys.ts";
import { isReachable } from "./blocks.ts";
import { conversationNotFound } from "./conversations.ts";

const PAGE_SIZE = 50;

const invalid = (message: string) => new ApiError(400, "invalid_request", message);
const idTaken = () => invalid("ID pesan sudah dipakai.");

export const messageColumns = {
  id: messages.id,
  conversationId: messages.conversationId,
  seq: messages.seq,
  senderId: messages.senderId,
  kind: messages.kind,
  targetId: messages.targetId,
  enc: messages.enc,
  payload: messages.payload,
  createdAt: messages.createdAt,
};

type MessageRow = Omit<Message, "createdAt"> & { createdAt: Date };

export const toMessage = (row: MessageRow): Message => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

export interface SavedMessage {
  message: Message;
  memberIds: string[];
  /** `false` kalau ini pengiriman ulang dari pesan yang sudah tersimpan. */
  isNew: boolean;
  /** Anggota yang bergabung setelah pesan yang diedit, jadi tidak boleh melihat isinya. */
  hiddenFrom?: string[];
  /** File milik pesan yang baru dihapus. Isinya masih ada di penyimpanan file. */
  detachedFileId?: string | undefined;
}

/**
 * Yang dibalas boleh pesan siapa saja. Yang diubah hanya pesan sendiri yang belum dihapus.
 * Hasilnya nomor urut pesan yang dituju.
 */
async function requireTarget(
  tx: Transaction,
  userId: string,
  targetId: string,
  { kind, conversationId }: Pick<NewMessage, "kind" | "conversationId">,
) {
  const [target] = await tx
    .select({
      seq: messages.seq,
      senderId: messages.senderId,
      kind: messages.kind,
      payload: messages.payload,
    })
    .from(messages)
    .where(and(eq(messages.id, targetId), eq(messages.conversationId, conversationId)));
  if (!target || ["system", "call"].includes(target.kind) || isChangeKind(target.kind)) {
    throw invalid("Pesan yang dituju tidak ditemukan.");
  }
  if (!isChangeKind(kind)) return target.seq;
  if (target.senderId !== userId) throw invalid("Hanya pesan sendiri yang bisa diubah.");
  if (target.payload === "") throw invalid("Pesan ini sudah dihapus.");
  if (kind === "edit" && target.kind !== "text") throw invalid("Hanya teks yang bisa diedit.");
  return target.seq;
}

/** Mengosongkan isi pesan dan semua editannya. */
const eraseMessage = (tx: Transaction, id: string) =>
  tx
    .update(messages)
    .set({ payload: "" })
    .where(or(eq(messages.id, id), and(eq(messages.targetId, id), eq(messages.kind, "edit"))));

/**
 * Menyimpan pesan dan memberinya nomor urut. Pesan dengan ID yang sama hanya disimpan sekali,
 * dan pengiriman ulangnya dijawab dengan nomor urut yang sama.
 */
export function saveMessage(
  db: Database,
  { userId, deviceId }: Session,
  { fileId, roster, ...input }: NewMessage,
) {
  return db.transaction(async (tx): Promise<SavedMessage> => {
    // Baris percakapan dikunci sampai selesai, jadi pesan lain menunggu giliran
    // dan nomor urutnya tidak pernah kembar atau terlewat.
    const [conversation] = await tx
      .select({ type: conversations.type, lastSeq: conversations.lastSeq })
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
      .for("update");
    // Dibaca setelah kuncinya didapat, supaya yang baru saja dikeluarkan tidak ikut terbaca.
    const members = await tx
      .select({ userId: conversationMembers.userId, joinedSeq: conversationMembers.joinedSeq })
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

    // Juga untuk edit dan hapus, supaya pesan yang dilaporkan tidak bisa diubah pengirimnya.
    const partnerId = memberIds.find((id) => id !== userId);
    const isDirect = conversation.type === "direct";
    if (isDirect && partnerId && !(await isReachable(tx, userId, partnerId))) {
      throw new ApiError(403, "forbidden", "Pesan tidak bisa dikirim ke orang ini.");
    }

    // Yang baru masuk harus ikut bisa membukanya, dan yang sudah keluar tidak boleh.
    if ((await findRoster(tx, userId, input.conversationId)).version !== roster) {
      throw new ApiError(409, "conflict", "Daftar perangkatnya baru saja berubah. Coba lagi.");
    }

    const { kind, targetId } = input;
    const targetSeq = targetId ? await requireTarget(tx, userId, targetId, input) : undefined;
    const hiddenFrom =
      kind === "edit" && targetSeq !== undefined
        ? members
            .filter((member) => member.userId !== userId && member.joinedSeq >= targetSeq)
            .map((member) => member.userId)
        : [];

    const seq = conversation.lastSeq + 1;
    const [saved] = await tx
      .insert(messages)
      .values({ ...input, seq, senderId: userId, senderDeviceId: deviceId })
      // Bentrok di sini berarti ID yang sama sedang dikirim ke percakapan lain.
      .onConflictDoNothing({ target: messages.id })
      .returning(messageColumns);
    if (!saved) throw idTaken();
    if (fileId) await attachFile(tx, userId, fileId, input.id);
    let detachedFileId: string | undefined;
    if (kind === "delete" && targetId) {
      await eraseMessage(tx, targetId);
      detachedFileId = await detachFile(tx, targetId);
    }
    await tx
      .update(conversations)
      .set({ lastSeq: seq })
      .where(eq(conversations.id, input.conversationId));

    return { message: toMessage(saved), memberIds, isNew: true, hiddenFrom, detachedFileId };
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

  const target = alias(messages, "target");
  const rows = await db
    .select({
      ...messageColumns,
      // Editan dari pesan yang tidak boleh dilihat dikirim tanpa isi, supaya nomornya tetap urut.
      // Yang ditulis sendiri selalu boleh dilihat.
      payload: sql<string>`case
        when ${messages.kind} = 'edit' and ${messages.senderId} <> ${userId}
          and ${target.seq} <= ${member.joinedSeq} then ''
        else ${messages.payload}
      end`,
    })
    .from(messages)
    .leftJoin(target, eq(target.id, messages.targetId))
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
