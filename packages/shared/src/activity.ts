import { z } from "zod";
import { idSchema } from "./id.ts";

/** Status online seseorang. */
export const presenceSchema = z.object({
  userId: z.uuid(),
  isOnline: z.boolean(),
  /** `null` kalau tidak diketahui atau disembunyikan. */
  lastSeenAt: z.iso.datetime().nullable(),
});

export const privacySchema = z.object({
  /**
   * Status online, terakhir dilihat, dan sedang mengetik. Yang menyembunyikannya juga tidak
   * melihat milik orang lain.
   */
  showsActivity: z.boolean(),
});

export type Presence = z.infer<typeof presenceSchema>;
export type Privacy = z.infer<typeof privacySchema>;

/** Seorang anggota sedang mengetik. */
export const typingSchema = z.object({ conversationId: idSchema, userId: idSchema });
export type Typing = z.infer<typeof typingSchema>;
