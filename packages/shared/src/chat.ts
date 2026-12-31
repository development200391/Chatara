import { z } from "zod";
import { type Presence, presenceSchema, type Typing, typingSchema } from "./activity.ts";
import {
  type CallEnd,
  type CallReply,
  type CallSignal,
  callEndSchema,
  callSignalSchema,
  type IncomingCall,
  incomingCallSchema,
  type StartCall,
} from "./call.ts";
import { errorSchema } from "./error.ts";
import { clientIdSchema, idSchema } from "./id.ts";
import { phoneSchema } from "./phone.ts";
import { withoutNull } from "./text.ts";
import { type Person, personSchema } from "./user.ts";

/** Batas isi pesan setelah dikemas, dalam karakter. */
export const PAYLOAD_MAX = 32_768;

/** Termasuk yang membuat grupnya. */
export const GROUP_MAX = 256;
export const TITLE_MAX = 50;

const seqSchema = z.number().int().min(0);

export const lookupUserSchema = z.object({ phone: phoneSchema });

const titleSchema = withoutNull(z.string().trim().min(1).max(TITLE_MAX));
const userIdsSchema = z
  .array(idSchema)
  .min(1)
  .max(GROUP_MAX - 1)
  .transform((ids) => [...new Set(ids)]);

export const openConversationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("direct"), userId: idSchema }),
  z.object({
    type: z.literal("group"),
    /** Dibuat di perangkat, supaya permintaan yang diulang tidak membuat dua grup. */
    id: clientIdSchema,
    title: titleSchema,
    memberIds: userIdsSchema,
  }),
]);

/** Hanya kolom yang dikirim yang diubah. */
export const updateGroupSchema = z
  .object({ title: titleSchema, avatarKey: idSchema.nullable() })
  .partial()
  .refine((group) => Object.keys(group).length > 0);
export const addMembersSchema = z.object({ userIds: userIdsSchema });

const roleSchema = z.enum(["member", "admin"]);
export const updateMemberSchema = z.object({ role: roleSchema });

export const memberSchema = personSchema.extend({
  /** Yang sudah keluar tetap ikut, supaya nama di pesan lamanya bisa ditampilkan. */
  role: z.enum([...roleSchema.options, "left"]),
  /** Semua pesan sampai nomor ini sudah ada di perangkatnya. */
  deliveredSeq: seqSchema,
  /** Semua pesan sampai nomor ini sudah dibacanya. */
  readSeq: seqSchema,
});

export const conversationSchema = z.object({
  id: z.uuid(),
  type: z.enum(["direct", "group"]),
  title: z.string().nullable(),
  avatarKey: idSchema.nullable(),
  /** Nomor urut pesan terakhir di server. */
  lastSeq: seqSchema,
  /** Pesan sampai nomor ini dikirim sebelum pengguna bergabung, jadi tidak bisa dilihat. */
  joinedSeq: seqSchema,
  /** Termasuk diri sendiri. */
  members: z.array(memberSchema),
  /** Pengguna ini memblokir lawan bicaranya. Yang diblokir tidak diberi tahu lewat sini. */
  isBlocked: z.boolean(),
});

export const conversationListSchema = z.array(conversationSchema);

/** Jenis pesan yang isinya sebuah file. */
export const fileKindSchema = z.enum(["image", "video", "file", "voice"]);
const isFileKind = (kind: string) => fileKindSchema.safeParse(kind).success;

const changeKindSchema = z.enum(["edit", "delete"]);
/** Mengubah pesan yang sudah ada, jadi tidak tampil sebagai pesan sendiri. */
export const isChangeKind = (kind: string) => changeKindSchema.safeParse(kind).success;

export const newMessageSchema = z
  .object({
    /** Dibuat di perangkat pengirim, supaya pengiriman ulang tidak membuat pesan dobel. */
    id: clientIdSchema,
    conversationId: idSchema,
    kind: z.enum(["text", ...fileKindSchema.options, ...changeKindSchema.options]),
    /** Pesan yang dibalas, diedit, atau dihapus. */
    targetId: idSchema.optional(),
    /** File yang sudah diunggah. Server perlu tahu, untuk mengatur siapa yang boleh mengunduhnya. */
    fileId: clientIdSchema.optional(),
    /** Versi enkripsi. */
    enc: z.literal(1),
    /** Terkunci, jadi tidak bisa dibaca server. */
    payload: withoutNull(z.string().min(1).max(PAYLOAD_MAX)),
    /** Versi daftar perangkat saat pesan ini dikunci. Yang sudah lama ditolak. */
    roster: z.string().max(64),
  })
  .refine(({ kind, fileId }) => isFileKind(kind) === (fileId !== undefined), { path: ["fileId"] })
  .refine(({ kind, targetId }) => !isChangeKind(kind) || targetId !== undefined, {
    path: ["targetId"],
  });

export const messageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  seq: seqSchema,
  senderId: z.uuid(),
  /** Bukan enum, supaya aplikasi versi lama tidak rusak saat menerima jenis pesan baru. */
  kind: z.string(),
  /** Pesan yang dibalas, diedit, atau dihapus. */
  targetId: z.uuid().nullable(),
  /** 0 berarti tidak terkunci: catatan dari server, atau pesan yang sudah dibuka di perangkat. */
  enc: z.number().int(),
  /** Kosong kalau pesannya sudah dihapus. */
  payload: z.string(),
  createdAt: z.iso.datetime(),
});

/**
 * Isi pesan berjenis `system`: apa yang berubah di grup. Ditulis oleh server, dan pengirimnya
 * adalah yang melakukan perubahan itu.
 */
export const groupEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("created"), title: z.string() }),
  z.object({ type: z.literal("renamed"), title: z.string() }),
  z.object({ type: z.literal("photo"), isRemoved: z.boolean() }),
  z.object({ type: z.literal("added"), userIds: z.array(z.uuid()) }),
  z.object({ type: z.literal("removed"), userId: z.uuid() }),
  z.object({ type: z.literal("left") }),
  z.object({ type: z.literal("role"), userId: z.uuid(), role: roleSchema }),
]);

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

/** Kabar bahwa pesan sampai nomor `seq` sudah diterima atau dibaca. */
export const receiptSchema = z.object({
  conversationId: idSchema,
  type: z.enum(["delivered", "read"]),
  seq: seqSchema,
});

/** Dari anggota `userId`. */
export const memberReceiptSchema = receiptSchema.extend({ userId: idSchema });

/** `messages` adalah catatan perubahan grup di dalam chat. */
export const conversationUpdateSchema = z.object({
  conversation: conversationSchema,
  messages: z.array(messageSchema),
});

export type Conversation = z.infer<typeof conversationSchema>;
export type Member = z.infer<typeof memberSchema>;
export type Role = z.infer<typeof roleSchema>;
export type UpdateGroup = z.infer<typeof updateGroupSchema>;
export type GroupEvent = z.infer<typeof groupEventSchema>;
export type FileKind = z.infer<typeof fileKindSchema>;
export type NewMessage = z.infer<typeof newMessageSchema>;
export type Message = z.infer<typeof messageSchema>;
export type MessagesQuery = z.infer<typeof messagesQuerySchema>;
export type MessagePage = z.infer<typeof messagePageSchema>;
export type SendReply = z.infer<typeof sendReplySchema>;
export type Receipt = z.infer<typeof receiptSchema>;
export type MemberReceipt = z.infer<typeof memberReceiptSchema>;
export type ConversationUpdate = z.infer<typeof conversationUpdateSchema>;

/** Event Socket.IO dari aplikasi ke server. */
export interface ClientEvents {
  "message:send": (message: NewMessage, reply: (result: SendReply) => void) => void;
  "receipt:send": (receipt: Receipt) => void;
  /** Aplikasinya mulai atau berhenti terlihat di layar. */
  "presence:active": (isActive: boolean) => void;
  /** Mulai melihat status satu orang, menggantikan yang sebelumnya. `null` berarti berhenti. */
  "presence:watch": (userId: string | null) => void;
  /** Diulang selama masih mengetik di percakapan ini. */
  typing: (conversationId: string) => void;
  "call:start": (call: StartCall, reply: (result: CallReply) => void) => void;
  "call:answer": (callId: string, reply: (result: CallReply) => void) => void;
  /** Melanjutkan panggilan setelah sambungan ke server sempat putus. */
  "call:resume": (callId: string, reply: (result: CallReply) => void) => void;
  "call:signal": (signal: CallSignal) => void;
  /** Menutup, membatalkan, atau menolak panggilan. */
  "call:end": (callId: string) => void;
}

/** Event Socket.IO dari server ke aplikasi. */
export interface ServerEvents {
  /** Dibalas apakah aplikasinya sedang terlihat. Kalau tidak, server mengirim notifikasi. */
  "message:new": (message: Message, reply: (status: { visible: boolean }) => void) => void;
  /** Ada kiriman kunci untuk perangkat ini, yang bisa diambil lewat API. */
  "envelopes:new": () => void;
  /** Grup atau blokirnya berubah. */
  "conversation:updated": (update: ConversationUpdate) => void;
  /** Hanya ke pengirim pesannya, dan ke perangkat lain milik pembacanya. */
  "receipt:new": (receipt: MemberReceipt) => void;
  /** Status orang yang sedang dilihat, sekali di awal lalu setiap berubah. */
  presence: (presence: Presence) => void;
  typing: (typing: Typing) => void;
  /** Profil sendiri atau orang yang pernah chat denganmu berubah. */
  "user:updated": (user: Person) => void;
  /** Dibalas seperti `message:new`. */
  "call:incoming": (call: IncomingCall, reply: (status: { visible: boolean }) => void) => void;
  /** Ke penelepon, begitu diangkat. */
  "call:answered": (callId: string) => void;
  "call:signal": (signal: CallSignal) => void;
  /** Panggilannya selesai, atau sudah diangkat di perangkat lain. */
  "call:ended": (end: CallEnd) => void;
}

/** Bentuk isi setiap event dari server, untuk diperiksa aplikasi. */
export const serverEventSchemas = {
  "message:new": messageSchema,
  "conversation:updated": conversationUpdateSchema,
  "receipt:new": memberReceiptSchema,
  presence: presenceSchema,
  typing: typingSchema,
  "user:updated": personSchema,
  "call:incoming": incomingCallSchema,
  "call:answered": idSchema,
  "call:signal": callSignalSchema,
  "call:ended": callEndSchema,
};
