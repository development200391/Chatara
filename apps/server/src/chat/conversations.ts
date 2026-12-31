import type { Conversation } from "@chatara/shared";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database, Transaction } from "../db/client.ts";
import { blocks, conversationMembers, conversations, users } from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { personColumns } from "../users.ts";

/** Dijawab sama, baik percakapannya tidak ada maupun pengirimnya bukan anggota. */
export const conversationNotFound = () =>
  new ApiError(404, "not_found", "Percakapan tidak ditemukan.");

export const conversationColumns = {
  id: conversations.id,
  type: conversations.type,
  title: conversations.title,
  avatarKey: conversations.avatarKey,
  lastSeq: conversations.lastSeq,
};

const memberColumns = {
  conversationId: conversationMembers.conversationId,
  role: conversationMembers.role,
  joinedSeq: conversationMembers.joinedSeq,
  formerTerms: conversationMembers.formerTerms,
  leftSeq: conversationMembers.leftSeq,
  leftTitle: conversationMembers.leftTitle,
  deliveredSeq: conversationMembers.lastDeliveredSeq,
  readSeq: conversationMembers.lastReadSeq,
  user: personColumns,
};

/** Semua yang pernah menjadi anggota, termasuk yang sudah keluar. */
export const findMembers = (db: Database | Transaction, conversationIds: string[]) =>
  db
    .select(memberColumns)
    .from(conversationMembers)
    .innerJoin(users, eq(users.id, conversationMembers.userId))
    .where(inArray(conversationMembers.conversationId, conversationIds));

export type MemberRow = Awaited<ReturnType<typeof findMembers>>[number];

/** Apakah `member` pernah menjadi anggota di antara kedua nomor ini. */
function wasThere({ formerTerms, ...latest }: MemberRow, from: number, until: number) {
  return [...formerTerms, latest].some(
    ({ joinedSeq, leftSeq }) => joinedSeq < until && (leftSeq ?? until) > from,
  );
}

/** Percakapan seperti yang boleh dilihat `viewer`. Setelah keluar, isinya berhenti di sana. */
export function viewOf(
  conversation: Omit<Conversation, "joinedSeq" | "members" | "isBlocked">,
  members: MemberRow[],
  { joinedSeq, leftSeq, leftTitle }: MemberRow,
  isBlocked = false,
): Conversation {
  const hasLeft = leftSeq !== null;
  const lastSeq = leftSeq ?? conversation.lastSeq;
  const until = leftSeq ?? Number.POSITIVE_INFINITY;
  return {
    ...conversation,
    ...(hasLeft && { title: leftTitle, avatarKey: null }),
    lastSeq,
    joinedSeq,
    members: members
      // Yang tidak pernah menjadi anggota di waktu yang sama tidak ikut.
      .filter((member) => wasThere(member, joinedSeq, until))
      .map(({ user, role, deliveredSeq, readSeq, ...member }) => ({
        ...user,
        // Yang masuk lagi setelah `viewer` keluar, baginya tetap mantan anggota.
        role: member.leftSeq !== null || member.joinedSeq >= until ? "left" : role,
        // Yang sudah keluar tidak perlu tahu kegiatan anggota lain sesudahnya.
        deliveredSeq: Math.min(deliveredSeq, lastSeq),
        readSeq: Math.min(readSeq, lastSeq),
      })),
    isBlocked,
  };
}

/** Percakapan milik pengguna ini. Yang belum ada pesannya hanya ikut kalau diminta lewat `id`. */
export async function findConversations(
  db: Database,
  userId: string,
  id?: string,
): Promise<Conversation[]> {
  const found = await db
    .select(conversationColumns)
    .from(conversations)
    .innerJoin(conversationMembers, eq(conversationMembers.conversationId, conversations.id))
    .where(
      and(
        eq(conversationMembers.userId, userId),
        id ? eq(conversations.id, id) : gt(conversations.lastSeq, 0),
      ),
    );
  if (found.length === 0) return [];

  const ids = found.map((conversation) => conversation.id);
  const byConversation = Map.groupBy(await findMembers(db, ids), (row) => row.conversationId);
  const blocked = await db
    .select({ id: blocks.blockedId })
    .from(blocks)
    .where(eq(blocks.blockerId, userId));
  const blockedIds = new Set(blocked.map(({ id }) => id));
  return found.flatMap((conversation) => {
    const members = byConversation.get(conversation.id) ?? [];
    const viewer = members.find((member) => member.user.id === userId);
    if (!viewer) return [];
    const isBlocked =
      conversation.type === "direct" && members.some(({ user }) => blockedIds.has(user.id));
    return [viewOf(conversation, members, viewer, isBlocked)];
  });
}

/** Yang percakapannya masih berjalan dengan pengguna ini. */
export async function findPartnerIds(db: Database, userId: string): Promise<string[]> {
  const own = alias(conversationMembers, "own");
  const partners = await db
    .selectDistinct({ id: conversationMembers.userId })
    .from(own)
    // Chat yang belum ada pesannya belum diketahui lawan bicaranya.
    .innerJoin(
      conversations,
      and(eq(conversations.id, own.conversationId), gt(conversations.lastSeq, 0)),
    )
    .innerJoin(conversationMembers, eq(conversationMembers.conversationId, own.conversationId))
    .where(and(eq(own.userId, userId), isNull(own.leftSeq), isNull(conversationMembers.leftSeq)));
  return partners.map(({ id }) => id);
}

/** Sama dari sisi mana pun, supaya satu pasangan hanya punya satu chat. */
export const directKeyOf = (userId: string, otherId: string) => [userId, otherId].sort().join(":");

/** Membuka chat 1-on-1, atau membuatnya kalau belum ada. */
export async function openDirect(
  db: Database,
  userId: string,
  otherId: string,
): Promise<Conversation> {
  if (userId === otherId) {
    throw new ApiError(400, "invalid_request", "Tidak bisa chat dengan diri sendiri.");
  }

  const id = await db.transaction(async (tx) => {
    const [other] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, otherId), isNull(users.deletedAt)));
    if (!other) throw new ApiError(404, "not_found", "Pengguna tidak ditemukan.");

    const [conversation] = await tx
      .insert(conversations)
      .values({ type: "direct", directKey: directKeyOf(userId, otherId) })
      // Mengisi nilai yang sama, supaya baris yang sudah ada ikut dikembalikan.
      .onConflictDoUpdate({
        target: conversations.directKey,
        set: { directKey: sql`excluded.direct_key` },
      })
      .returning({ id: conversations.id });
    if (!conversation) throw new Error("Percakapan gagal disimpan");

    await tx
      .insert(conversationMembers)
      .values([userId, otherId].map((id) => ({ conversationId: conversation.id, userId: id })))
      .onConflictDoNothing();
    return conversation.id;
  });

  const [conversation] = await findConversations(db, userId, id);
  if (!conversation) throw conversationNotFound();
  return conversation;
}
