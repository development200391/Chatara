import { z } from "zod";
import { phoneSchema } from "./phone.ts";
import { userSchema } from "./user.ts";

/** Banyaknya nomor dalam satu permintaan. */
export const CONTACTS_MAX = 500;

export const matchContactsSchema = z.object({
  phones: z.array(phoneSchema).min(1).max(CONTACTS_MAX),
});

/** Hanya kontak yang memakai Chatara. */
export const matchedUsersSchema = z.array(userSchema);
