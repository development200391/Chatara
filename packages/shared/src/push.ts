import { z } from "zod";

/** Langganan Web Push dari browser. */
const webTargetSchema = z.object({
  type: z.literal("web"),
  endpoint: z.url({ protocol: /^https$/ }).max(1024),
  keys: z.object({ p256dh: z.base64url().length(87), auth: z.base64url().length(22) }),
});

/** Ke mana notifikasi untuk satu perangkat dikirim. */
export const pushTargetSchema = z.discriminatedUnion("type", [webTargetSchema]);

export const pushConfigSchema = z.object({
  /** Kunci publik untuk berlangganan Web Push. `null` kalau server belum mengaturnya. */
  webKey: z.string().nullable(),
});

export type PushTarget = z.infer<typeof pushTargetSchema>;
export type PushConfig = z.infer<typeof pushConfigSchema>;

/** Yang diterima perangkat. Isi pesannya sengaja tidak ikut. */
export interface PushNotice {
  conversationId: string;
  /** Nama pengirim. */
  title: string;
}
