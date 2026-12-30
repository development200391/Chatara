import type { User } from "@chatara/shared";
import { eq } from "drizzle-orm";
import type { Database } from "./db/client.ts";
import { users } from "./db/schema.ts";

/** Kolom yang boleh dilihat pemilik akun. Bentuknya sama dengan `userSchema`. */
export const userColumns = {
  id: users.id,
  phone: users.phone,
  name: users.name,
  about: users.about,
  avatarKey: users.avatarKey,
};

export async function findUserById(db: Database, id: string): Promise<User | undefined> {
  const [user] = await db.select(userColumns).from(users).where(eq(users.id, id));
  return user;
}
