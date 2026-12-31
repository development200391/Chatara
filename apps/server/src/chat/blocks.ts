import type { Conversation } from "@chatara/shared";
import { and, eq, isNull, notExists, or, type SQLWrapper } from "drizzle-orm";
import type { Database, Transaction } from "../db/client.ts";
import { blocks, users } from "../db/schema.ts";
import { openDirect } from "./conversations.ts";

/** Berlaku dua arah: tidak peduli siapa yang memblokir. */
const between = (userId: string, otherId: string | SQLWrapper) =>
  or(
    and(eq(blocks.blockerId, userId), eq(blocks.blockedId, otherId)),
    and(eq(blocks.blockerId, otherId), eq(blocks.blockedId, userId)),
  );

/** Syarat untuk query lain. `otherId` boleh berupa kolom. */
export const notBlocked = (
  db: Database | Transaction,
  userId: string,
  otherId: string | SQLWrapper,
) => notExists(db.select({ id: blocks.blockerId }).from(blocks).where(between(userId, otherId)));

/** Tidak ada blokir di antara keduanya, dan akun `otherId` belum dihapus. */
export const isReachable = async (db: Database | Transaction, userId: string, otherId: string) =>
  (await db.$count(
    users,
    and(eq(users.id, otherId), isNull(users.deletedAt), notBlocked(db, userId, otherId)),
  )) > 0;

/** Memblokir seseorang atau membukanya lagi. Hasilnya chat 1-on-1 dengan orang itu. */
export async function setBlocked(
  db: Database,
  userId: string,
  otherId: string,
  isBlocked: boolean,
): Promise<Conversation> {
  // Sekalian memastikan orangnya ada, dan bukan diri sendiri.
  const conversation = await openDirect(db, userId, otherId);
  if (isBlocked) {
    await db.insert(blocks).values({ blockerId: userId, blockedId: otherId }).onConflictDoNothing();
  } else {
    await db.delete(blocks).where(and(eq(blocks.blockerId, userId), eq(blocks.blockedId, otherId)));
  }
  return { ...conversation, isBlocked };
}
