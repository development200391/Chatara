import { z } from "zod";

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
export interface Typing {
  conversationId: string;
  userId: string;
}
