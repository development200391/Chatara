import { z } from "zod";
import type { CallKind } from "./call.ts";

/** Langganan Web Push dari browser. */
const webTargetSchema = z.object({
  type: z.literal("web"),
  endpoint: z.url({ protocol: /^https$/ }).max(1024),
  keys: z.object({ p256dh: z.base64url().length(87), auth: z.base64url().length(22) }),
});

/** Alamat perangkat Android di Firebase Cloud Messaging. */
const androidTargetSchema = z.object({
  type: z.literal("android"),
  token: z.string().regex(/^[\w:-]{20,1024}$/),
});

/** Ke mana notifikasi untuk satu perangkat dikirim. */
export const pushTargetSchema = z.discriminatedUnion("type", [
  webTargetSchema,
  androidTargetSchema,
]);

export const pushConfigSchema = z.object({
  /** Kunci publik untuk berlangganan Web Push. `null` kalau server belum mengaturnya. */
  webKey: z.string().nullable(),
  /** Apakah server bisa mengirim notifikasi ke Android. */
  android: z.boolean(),
});

export type PushTarget = z.infer<typeof pushTargetSchema>;
export type PushConfig = z.infer<typeof pushConfigSchema>;

/** Yang diterima perangkat. Isi pesannya sengaja tidak ikut. */
export interface PushNotice {
  conversationId: string;
  /** Nama pengirim atau penelepon. */
  title: string;
  /** Kosong untuk pesan biasa. */
  call?: {
    id: string;
    kind: CallKind;
    /** `over` berarti deringnya cukup dihentikan, contohnya karena diangkat di perangkat lain. */
    state: "ringing" | "missed" | "over";
  };
}
