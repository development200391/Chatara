import { users } from "./db/schema.ts";

/** Kolom yang boleh dilihat pemilik akun. Bentuknya sama dengan `userSchema`. */
export const userColumns = {
  id: users.id,
  phone: users.phone,
  name: users.name,
  about: users.about,
  avatarKey: users.avatarKey,
};
