import type { Person } from "@chatara/shared";
import { and, eq, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import { unauthorized } from "./auth/guard.ts";
import { revokedColumns } from "./auth/sessions.ts";
import type { Session } from "./auth/tokens.ts";
import { type GroupUpdate, removeMember } from "./chat/groups.ts";
import type { Database, Transaction } from "./db/client.ts";
import {
  blocks,
  conversationMembers,
  conversations,
  devices,
  keyBackups,
  users,
} from "./db/schema.ts";
import { isAccount, personColumns } from "./users.ts";

export interface DeletedAccount {
  /** Yang tersisa, untuk ditampilkan ke teman chatnya. */
  user: Person;
  /** Grup yang ditinggalkannya. */
  updates: GroupUpdate[];
  deviceIds: string[];
  /** Foto profil yang tidak dipakai lagi. */
  avatarKey: string | null;
}

/** Semua percakapannya, termasuk grup yang sudah lama ditinggalkan. */
const isOwn = (tx: Transaction, userId: string) =>
  inArray(
    conversations.id,
    tx
      .select({ id: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, userId)),
  );

/** Menghapus percakapannya yang tidak bisa dibaca siapa pun lagi. */
function removeUnreadable(tx: Transaction, userId: string) {
  const readers = tx
    .select({ id: users.id })
    .from(conversationMembers)
    .innerJoin(users, eq(users.id, conversationMembers.userId))
    .where(and(eq(conversationMembers.conversationId, conversations.id), isNull(users.deletedAt)));
  return tx.delete(conversations).where(and(isOwn(tx, userId), notExists(readers)));
}

/**
 * Menghapus data diri, dan keluar dari semua grup. Barisnya sendiri tetap ada tanpa isi, karena
 * pesan yang sudah terkirim masih milik penerimanya.
 */
export function deleteAccount(db: Database, session: Session): Promise<DeletedAccount> {
  const { userId } = session;
  return db.transaction(async (tx) => {
    // Yang sedang memasukkannya ke grup menunggu, lalu tahu bahwa akunnya sudah tidak ada.
    // Penguncian ini tidak menahan pesan yang sedang dikirimnya, jadi tidak saling menunggu.
    const [known] = await tx
      .select({ avatarKey: users.avatarKey })
      .from(users)
      .where(isAccount(userId))
      .for("no key update");
    if (!known) throw unauthorized();
    // Chat berdua juga, supaya dua orang yang menghapus akun bersamaan tidak saling dikira masih
    // ada.
    await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(isOwn(tx, userId))
      .orderBy(conversations.id)
      .for("update");
    // Dibaca setelah dikunci, karena bisa saja ia baru dikeluarkan.
    const groups = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .innerJoin(conversationMembers, eq(conversationMembers.conversationId, conversations.id))
      .where(
        and(
          eq(conversationMembers.userId, userId),
          isNull(conversationMembers.leftSeq),
          eq(conversations.type, "group"),
        ),
      )
      .orderBy(conversations.id);

    const [user] = await tx
      .update(users)
      .set({
        phone: null,
        name: null,
        about: null,
        avatarKey: null,
        accountKey: null,
        showsActivity: false,
        deletedAt: sql`now()`,
      })
      .where(eq(users.id, userId))
      .returning(personColumns);
    if (!user) throw unauthorized();
    // Kunci publiknya tetap ada. Tanpa itu, teman yang sedang offline tidak bisa membuka pesan
    // terakhirnya.
    const revoked = await tx
      .update(devices)
      .set({ ...revokedColumns, name: "" })
      .where(eq(devices.userId, userId))
      .returning({ id: devices.id });
    await tx.delete(keyBackups).where(eq(keyBackups.userId, userId));
    await tx.delete(blocks).where(or(eq(blocks.blockerId, userId), eq(blocks.blockedId, userId)));

    // Setelah datanya kosong, supaya kabar ke anggota lain tidak lagi memuat nama dan nomornya.
    const updates: GroupUpdate[] = [];
    for (const { id } of groups) updates.push(await removeMember(tx, session, id, userId));
    await removeUnreadable(tx, userId);
    return { user, updates, deviceIds: revoked.map(({ id }) => id), avatarKey: known.avatarKey };
  });
}
