import {
  type Conversation,
  GROUP_MAX,
  type GroupEvent,
  type Message,
  type Role,
  type UpdateGroup,
} from "@chatara/shared";
import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { unauthorized } from "../auth/guard.ts";
import type { Session } from "../auth/tokens.ts";
import type { Database, Transaction } from "../db/client.ts";
import { conversationMembers, conversations, messages, users } from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { holdAccounts } from "../users.ts";
import { notBlocked } from "./blocks.ts";
import {
  conversationColumns,
  conversationNotFound,
  findMembers,
  type MemberRow,
  viewOf,
} from "./conversations.ts";
import { messageColumns, toMessage } from "./messages.ts";

/** Hasil satu perubahan grup, untuk dikirim ke semua anggotanya. */
export interface GroupUpdate {
  /** Catatan perubahannya di dalam chat. Kosong kalau tidak ada yang berubah. */
  messages: Message[];
  /** Grupnya menurut setiap anggota, termasuk yang baru saja keluar. */
  views: Map<string, Conversation>;
}

interface Group {
  tx: Transaction;
  id: string;
  title: string | null;
  avatarKey: string | null;
  lastSeq: number;
  /** Yang masih menjadi anggota. */
  members: MemberRow[];
  self: MemberRow;
}

const invalid = (message: string) => new ApiError(400, "invalid_request", message);

const cannotAdd = () => new ApiError(404, "not_found", "Orang ini tidak bisa ditambahkan ke grup.");

/** Siapa saja yang boleh dimasukkan ke grup. Yang memblokir atau diblokir dilewati. */
const findAddable = (tx: Transaction, { userId }: Session, userIds: string[]) =>
  tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        inArray(users.id, userIds),
        ne(users.id, userId),
        isNull(users.deletedAt),
        notBlocked(tx, userId, users.id),
      ),
    );

const isOf = (id: string, userId: string) =>
  and(eq(conversationMembers.conversationId, id), eq(conversationMembers.userId, userId));

function requireAdmin({ self }: Group) {
  if (self.role !== "admin") {
    throw new ApiError(403, "forbidden", "Hanya admin grup yang bisa melakukan ini.");
  }
}

function findTarget({ members }: Group, userId: string): MemberRow {
  const target = members.find((member) => member.user.id === userId);
  if (!target) throw new ApiError(404, "not_found", "Orang ini bukan anggota grup.");
  return target;
}

/** Mencatat perubahannya sebagai pesan, setelah pesan nomor `lastSeq`. */
async function record(
  tx: Transaction,
  { userId, deviceId }: Session,
  { id, lastSeq }: Pick<Group, "id" | "lastSeq">,
  events: GroupEvent[],
): Promise<GroupUpdate> {
  const saved =
    events.length === 0
      ? []
      : await tx
          .insert(messages)
          .values(
            events.map((event, index) => ({
              id: sql`uuidv7()`,
              conversationId: id,
              seq: lastSeq + 1 + index,
              senderId: userId,
              senderDeviceId: deviceId,
              kind: "system",
              enc: 0,
              payload: JSON.stringify(event),
            })),
          )
          .returning(messageColumns);
  const [conversation] = await tx
    .update(conversations)
    .set({ lastSeq: lastSeq + events.length })
    .where(eq(conversations.id, id))
    .returning(conversationColumns);
  if (!conversation) throw conversationNotFound();

  const members = await findMembers(tx, [id]);
  const involved = members.filter(({ leftSeq }) => leftSeq === null || leftSeq > lastSeq);
  return {
    messages: saved.map(toMessage).sort((a, b) => a.seq - b.seq),
    views: new Map(
      involved.map((member) => [member.user.id, viewOf(conversation, members, member)]),
    ),
  };
}

/**
 * Menjalankan satu perubahan. Baris grupnya dikunci sampai selesai, jadi perubahan dan pesan
 * lain menunggu giliran.
 */
function changeGroup(
  db: Database | Transaction,
  session: Session,
  id: string,
  change: (group: Group) => Promise<GroupEvent[]>,
): Promise<GroupUpdate> {
  return db.transaction(async (tx) => {
    const [conversation] = await tx
      .select(conversationColumns)
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.type, "group")))
      .for("update");
    const members = (await findMembers(tx, [id])).filter((member) => member.leftSeq === null);
    const self = members.find((member) => member.user.id === session.userId);
    if (!conversation || !self) throw conversationNotFound();

    const { title, avatarKey, lastSeq } = conversation;
    const group = { tx, id, title, avatarKey, lastSeq, members, self };
    return record(tx, session, group, await change(group));
  });
}

interface NewGroup {
  id: string;
  title: string;
  memberIds: string[];
}

/** Pembuatnya menjadi admin. Permintaan yang diulang dengan ID yang sama tidak membuat grup lagi. */
export async function createGroup(
  db: Database,
  session: Session,
  { id, title, memberIds }: NewGroup,
): Promise<GroupUpdate> {
  const { userId } = session;
  const created = await db.transaction(async (tx) => {
    const held = await holdAccounts(tx, [userId, ...memberIds]);
    if (!held.includes(userId)) throw unauthorized();
    const others = await findAddable(tx, session, memberIds);
    if (others.length === 0) throw cannotAdd();

    const inserted = await tx
      .insert(conversations)
      .values({ id, type: "group", title })
      .onConflictDoNothing()
      .returning({ id: conversations.id });
    if (inserted.length === 0) return undefined;

    await tx
      .insert(conversationMembers)
      .values([
        { conversationId: id, userId, role: "admin" },
        ...others.map((user) => ({ conversationId: id, userId: user.id })),
      ]);
    return record(tx, session, { id, lastSeq: 0 }, [{ type: "created", title }]);
  });
  return created ?? changeGroup(db, session, id, async () => []);
}

export const updateGroup = (
  db: Database,
  session: Session,
  id: string,
  { title, avatarKey }: UpdateGroup,
) =>
  changeGroup(db, session, id, async (group) => {
    requireAdmin(group);
    const events: GroupEvent[] = [];
    if (title !== undefined && title !== group.title) events.push({ type: "renamed", title });
    if (avatarKey !== undefined && avatarKey !== group.avatarKey) {
      events.push({ type: "photo", isRemoved: avatarKey === null });
    }
    if (events.length > 0) {
      await group.tx
        .update(conversations)
        .set({ title, avatarKey })
        .where(eq(conversations.id, id));
    }
    return events;
  });

/** Yang sudah menjadi anggota dilewati. Anggota baru tidak bisa melihat pesan sebelumnya. */
const joinGroup = (tx: Transaction, session: Session, id: string, userIds: string[]) =>
  changeGroup(tx, session, id, async (group) => {
    requireAdmin(group);
    const { tx, members, lastSeq } = group;
    const current = new Set(members.map((member) => member.user.id));
    const wanted = userIds.filter((userId) => !current.has(userId));
    if (wanted.length === 0) return [];
    const found = await findAddable(tx, session, wanted);
    if (found.length === 0) throw cannotAdd();
    if (members.length + found.length > GROUP_MAX) {
      throw invalid(`Grup maksimal ${GROUP_MAX} anggota.`);
    }

    const joined = {
      role: "member" as const,
      joinedSeq: lastSeq,
      leftSeq: null,
      leftTitle: null,
      // Pesan sebelumnya tidak akan pernah diterimanya, jadi tidak ditunggu.
      lastDeliveredSeq: lastSeq,
      lastReadSeq: lastSeq,
    };
    await tx
      .insert(conversationMembers)
      .values(
        found.map((user) => ({
          conversationId: id,
          userId: user.id,
          ...joined,
        })),
      )
      // Yang pernah keluar masuk lagi sebagai anggota baru.
      .onConflictDoUpdate({
        target: [conversationMembers.conversationId, conversationMembers.userId],
        set: {
          ...joined,
          formerTerms: sql`${conversationMembers.formerTerms} || jsonb_build_array(jsonb_build_object(
            'joinedSeq', ${conversationMembers.joinedSeq}, 'leftSeq', ${conversationMembers.leftSeq}
          ))`,
        },
        setWhere: isNotNull(conversationMembers.leftSeq),
      });
    return [{ type: "added", userIds: found.map((user) => user.id) }];
  });

export const addMembers = (db: Database, session: Session, id: string, userIds: string[]) =>
  db.transaction(async (tx) => {
    await holdAccounts(tx, userIds);
    return joinGroup(tx, session, id, userIds);
  });

export const setRole = (db: Database, session: Session, id: string, userId: string, role: Role) =>
  changeGroup(db, session, id, async (group) => {
    requireAdmin(group);
    const target = findTarget(group, userId);
    if (target.role === role) return [];
    if (
      role === "member" &&
      group.members.every(({ role, user }) => role !== "admin" || user.id === userId)
    ) {
      throw invalid("Grup harus punya admin. Jadikan orang lain admin dulu.");
    }
    await group.tx.update(conversationMembers).set({ role }).where(isOf(id, userId));
    return [{ type: "role", userId, role }];
  });

/** Admin mengeluarkan anggota, atau siapa pun mengeluarkan dirinya sendiri. */
export const removeMember = (
  db: Database | Transaction,
  session: Session,
  id: string,
  userId: string,
) =>
  changeGroup(db, session, id, async (group) => {
    const isLeaving = userId === session.userId;
    if (!isLeaving) requireAdmin(group);
    const target = findTarget(group, userId);

    const events: GroupEvent[] = isLeaving ? [{ type: "left" }] : [{ type: "removed", userId }];
    const others = group.members.filter((member) => member !== target);
    const heir = others.toSorted(
      (a, b) => a.joinedSeq - b.joinedSeq || a.user.id.localeCompare(b.user.id),
    )[0];
    // Grup tidak boleh tanpa admin, jadi diteruskan ke yang paling lama menjadi anggota.
    if (heir && others.every((member) => member.role !== "admin")) {
      await group.tx
        .update(conversationMembers)
        .set({ role: "admin" })
        .where(isOf(id, heir.user.id));
      events.unshift({ type: "role", userId: heir.user.id, role: "admin" });
    }

    await group.tx
      .update(conversationMembers)
      .set({ leftSeq: group.lastSeq + events.length, leftTitle: group.title })
      .where(isOf(id, userId));
    return events;
  });
