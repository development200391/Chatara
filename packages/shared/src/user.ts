import { z } from "zod";
import { idSchema } from "./id.ts";
import { phoneSchema } from "./phone.ts";
import { withoutNull } from "./text.ts";

export const NAME_MAX = 50;
export const ABOUT_MAX = 140;

export const userSchema = z.object({
  id: z.uuid(),
  phone: phoneSchema,
  /** `null` berarti profil belum diisi. */
  name: z.string().nullable(),
  about: z.string().nullable(),
  /** ID file foto profilnya. */
  avatarKey: idSchema.nullable(),
});

/** Orang lain di dalam percakapan, juga yang akunnya sudah dihapus. */
export const personSchema = userSchema.extend({
  /** `null` berarti akunnya sudah dihapus. */
  phone: phoneSchema.nullable(),
});

/** Hanya kolom yang dikirim yang diubah. */
export const updateProfileSchema = z
  .object({
    name: withoutNull(z.string().trim().min(1).max(NAME_MAX)),
    about: withoutNull(z.string().trim().min(1).max(ABOUT_MAX)).nullable(),
    /** `null` berarti fotonya dihapus. */
    avatarKey: idSchema.nullable(),
  })
  .partial()
  .refine((profile) => Object.keys(profile).length > 0);

export type User = z.infer<typeof userSchema>;
export type Person = z.infer<typeof personSchema>;
export type UpdateProfile = z.infer<typeof updateProfileSchema>;
