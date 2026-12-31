import type { User } from "@chatara/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database, Transaction } from "./db/client.ts";
import { users } from "./db/schema.ts";

/** Bentuknya sama dengan `personSchema`. */
export const personColumns = {
  id: users.id,
  phone: users.phone,
  name: users.name,
  about: users.about,
  avatarKey: users.avatarKey,
};

/** Bentuknya sama dengan `userSchema`, jadi hanya untuk akun yang belum dihapus. */
export const userColumns = { ...personColumns, phone: sql<string>`${users.phone}` };

/** Pengguna ini, asalkan akunnya belum dihapus. */
export const isAccount = (id: string) => and(eq(users.id, id), isNull(users.deletedAt));

export async function findUserById(db: Database, id: string): Promise<User | undefined> {
  const [user] = await db.select(userColumns).from(users).where(isAccount(id));
  return user;
}

/**
 * Akun-akun ini tidak bisa dihapus sampai transaksinya selesai. Hasilnya ID yang memang masih ada.
 * Selalu dipanggil sebelum percakapannya dikunci, supaya tidak saling menunggu.
 */
export async function holdAccounts(tx: Transaction, ids: string[]): Promise<string[]> {
  const held = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, ids), isNull(users.deletedAt)))
    .orderBy(users.id)
    .for("share");
  return held.map(({ id }) => id);
}
