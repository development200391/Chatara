import { z } from "zod";
import { errorSchema } from "./error.ts";
import { clientIdSchema, idSchema } from "./id.ts";
import { phoneSchema } from "./phone.ts";
import { withoutNull } from "./text.ts";
import { userSchema } from "./user.ts";

/** Batas isi pesan setelah dikemas, dalam karakter. */
export const PAYLOAD_MAX = 32_768;

const seqSchema = z.number().int().min(0);

export const lookupUserSchema = z.object({ phone: phoneSchema });

export const openConversationSchema = z.object({
  type: z.literal("direct"),
  userId: idSchema,
});

export const conversationSchema = z.object({
  id: z.uuid(),
  type: z.enum(["direct", "group"]),
  title: z.string().nullable(),
  avatarKey: z.string().nullable(),
  /** Nomor urut pesan terakhir di server. */
  lastSeq: seqSchema,
  /** Termasuk diri sendiri. */
  members: z.array(userSchema),
});

export const conversationListSchema = z.array(conversationSchema);

export const newMessageSchema = z.object({
  /** Dibuat di perangkat pengirim, supaya pengiriman ulang tidak membuat pesan dobel. */
  id: clientIdSchema,
  conversationId: idSchema,
  kind: z.enum(["text"]),
  /** Versi enkripsi. 0 berarti belum terenkripsi end-to-end. */
  enc: z.literal(0),
  /** Tidak dibaca server. */
  payload: withoutNull(z.string().min(1).max(PAYLOAD_MAX)),
});

export const messageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  seq: seqSchema,
  senderId: z.uuid(),
  /** Bukan enum, supaya aplikasi versi lama tidak rusak saat menerima jenis pesan baru. */
  kind: z.string(),
  enc: z.number().int(),
  payload: z.string(),
  createdAt: z.iso.datetime(),
});

const cursorSchema = z.coerce.number().int().min(0).max(2_147_483_647).optional();

/** `after` untuk sinkron, `before` untuk pesan lama. Tanpa keduanya: pesan terbaru. */
export const messagesQuerySchema = z
  .object({ after: cursorSchema, before: cursorSchema })
  .refine(({ after, before }) => after === undefined || before === undefined);

export const messagePageSchema = z.object({
  /** Selalu urut dari `seq` terkecil. */
  messages: z.array(messageSchema),
  /** Masih ada pesan lagi ke arah yang diminta. */
  hasMore: z.boolean(),
});

export const sendReplySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), seq: seqSchema, createdAt: z.iso.datetime() }),
  errorSchema.extend({ ok: z.literal(false) }),
]);

export type Conversation = z.infer<typeof conversationSchema>;
export type NewMessage = z.infer<typeof newMessageSchema>;
export type Message = z.infer<typeof messageSchema>;
export type MessagesQuery = z.infer<typeof messagesQuerySchema>;
export type MessagePage = z.infer<typeof messagePageSchema>;
export type SendReply = z.infer<typeof sendReplySchema>;

/** Event Socket.IO dari aplikasi ke server. */
export interface ClientEvents {
  "message:send": (message: NewMessage, reply: (result: SendReply) => void) => void;
}

/** Event Socket.IO dari server ke aplikasi. */
export interface ServerEvents {
  /** Dibalas apakah aplikasinya sedang terlihat. Kalau tidak, server mengirim notifikasi. */
  "message:new": (message: Message, reply: (status: { visible: boolean }) => void) => void;
}
