import type { ReportReason } from "@chatara/shared";
import { callRecordOf } from "./callRecord.ts";
import { formatDay, formatTime } from "./dates.ts";
import { type Attachment, unpackFile } from "./file.ts";
import { describeEvent, hasAccount, nameOf, roleOf, senderNameOf } from "./group.ts";
import { timeOfId } from "./id.ts";
import { isDeleted, isHeld, isLocked } from "./rules.ts";
import type { Chat, LocalConversation, LocalMessage } from "./store.ts";
import { unpackText } from "./text.ts";
import { hasOldKey } from "./trust.ts";

/** Lawan bicara di chat 1-on-1. */
export const partnerOf = ({ type, members }: LocalConversation, ownId: string) =>
  type === "direct" ? members.find((member) => member.id !== ownId) : undefined;

export const titleOf = (conversation: LocalConversation, ownId: string) => {
  const partner = partnerOf(conversation, ownId);
  return conversation.title ?? (partner ? nameOf(partner) : "Chat");
};

/** Kenapa tidak ada lagi yang bisa ditulis di sini. `undefined` kalau masih bisa. */
export function closedNoteOf(conversation: LocalConversation, ownId: string): string | undefined {
  if (roleOf(conversation, ownId) === "left") return "Kamu sudah bukan anggota grup ini.";
  const partner = partnerOf(conversation, ownId);
  return partner && !hasAccount(partner) ? "Akun ini sudah dihapus." : undefined;
}

/** Foto profil lawan bicara, atau foto grup. */
export const photoOf = (conversation: LocalConversation, ownId: string) =>
  partnerOf(conversation, ownId)?.avatarKey ?? conversation.avatarKey;

/** Huruf di dalam avatar, kalau fotonya tidak ada atau belum diunduh. */
export const initialOf = (name: string) => (name.match(/\p{L}/u)?.[0] ?? "#").toUpperCase();

/** Jumlah pesan yang belum dibaca. */
export const formatCount = (count: number) => (count > 99 ? "99+" : String(count));

function describeFile(file: Attachment): string {
  if (file.kind === "file") return file.name;
  return { image: "Foto", video: "Video", voice: "Pesan suara" }[file.kind];
}

/** Ditampilkan sebagai ganti isi pesannya. `undefined` kalau isinya memang bisa dibaca. */
export function describeMissing(message: LocalMessage): string | undefined {
  if (message.isMissing) return "Isi pesan ini tidak tersedia";
  if (isDeleted(message)) return "Pesan ini dihapus";
  return isLocked(message) ? "Pesan ini belum bisa dibuka" : undefined;
}

/** Jarak wajar antara waktu menulis dan waktu diterima server. Jam di HP bisa sedikit meleset. */
const DELAY_MS = 5 * 60 * 1000;

/**
 * Kapan pesan ini ditulis, kalau jauh dari waktu yang dikatakan server. Diambil dari ID-nya, yang
 * ikut dikunci. Pesan lama yang diputar ulang server jadi kelihatan.
 */
function describeWritten({ id, createdAt }: LocalMessage): string | undefined {
  const time = timeOfId(id);
  if (Number.isNaN(time) || Math.abs(Date.parse(createdAt) - time) < DELAY_MS) return undefined;
  const written = new Date(time).toISOString();
  const day = formatDay(written);
  if (day === formatDay(createdAt)) return `Ditulis ${formatTime(written)}`;
  return `Ditulis ${/^\d/.test(day) ? day : day.toLowerCase()}, ${formatTime(written)}`;
}

/** Keterangan di sebelah jam pesannya. */
export function describeDetails(message: LocalMessage): string[] {
  const isReadable = describeMissing(message) === undefined;
  return [
    isReadable && describeWritten(message),
    message.isEdited && "Diedit",
    hasOldKey(message) && "Kunci lama",
  ].filter((each) => typeof each === "string");
}

/** Kode pemulihan dalam dua baris. */
export const formatRecoveryCode = (code: string) => code.replace(/.{20}/, "$&\n");

/** Kode keamanan dalam tiga baris, supaya gampang dibacakan. */
export const formatSecurityCode = (code: string) =>
  (code.match(/.{20}/g) ?? []).map((line) => line.replace(/.{5}(?=.)/g, "$& ")).join("\n");

export const securityCodeHint = (name: string) =>
  `Cocokkan dengan kode di HP ${name}, sebaiknya saat bertemu. Kalau sama, hanya kalian berdua yang bisa membaca chat ini.`;

/** Pemberitahuan di layar chat, untuk orang-orang di `changedIds`. */
export function describeChangedKeys(conversation: LocalConversation, changedIds: string[]) {
  const names = changedIds.map((id) => senderNameOf(conversation, id)).join(", ");
  return `Kode keamanan ${names} berubah. Biasanya karena ganti HP tanpa kode pemulihan.`;
}

/** Pemberitahuan di layar chat, untuk orang-orang di `unannouncedIds`. */
export function describeUnannounced(
  conversation: LocalConversation,
  unannouncedIds: string[],
  ownId: string,
) {
  const names = unannouncedIds.map((id) => senderNameOf(conversation, id)).join(", ");
  const isWaiting = isHeld(conversation) && roleOf(conversation, ownId) !== "left";
  return `Tidak tercatat siapa yang menambahkan ${names} ke grup ini. Itu wajar kalau masuknya saat kamu di luar grup. Kalau bukan, pastikan dulu ke anggota lain. Tekan Mengerti untuk membuka pesannya${isWaiting ? " dan mengirim pesanmu" : ""}.`;
}

function describeContent(message: LocalMessage): string {
  const missing = describeMissing(message);
  if (missing) return missing;
  const file = unpackFile(message);
  return file ? describeFile(file) : (unpackText(message.payload) ?? "Pesan");
}

export interface Quote {
  /** Kosong kalau pesannya tidak ada di perangkat ini. */
  sender?: string;
  text: string;
}

/** Cuplikan pesan yang dibalas. */
export function quoteOf(
  message: LocalMessage | undefined,
  conversation: LocalConversation,
  ownId: string,
): Quote {
  if (!message) return { text: "Pesan lama" };
  const { senderId } = message;
  return {
    sender: senderId === ownId ? "Kamu" : senderNameOf(conversation, senderId),
    text: describeContent(message),
  };
}

export type MessageAction = "reply" | "edit" | "delete";

export const actionLabels: Record<MessageAction, string> = {
  reply: "Balas",
  edit: "Edit",
  delete: "Hapus",
};

/** Akibat menghapus akun, ditampilkan sebelum pengguna memutuskan. */
export const deletionNotes = [
  "Nomor, nama, foto, dan cadangan kuncimu dihapus dari server.",
  "Kamu keluar dari semua grup, dan semua chat di perangkatmu terhapus.",
  "Pesan yang sudah terkirim tetap ada di perangkat penerimanya.",
];

/** Penjelasan sebelum memblokir lawan bicara. */
export const blockWarning =
  "Kalian tidak bisa saling mengirim pesan di chat ini, dan tidak bisa melihat status online.";

export const reportLabels: Record<ReportReason, string> = {
  spam: "Spam",
  scam: "Penipuan",
  harassment: "Pelecehan atau ancaman",
  other: "Lainnya",
};

/** Yang bisa dilakukan pada pesan ini. Yang belum terkirim punya tombolnya sendiri. */
export function actionsFor(message: LocalMessage, ownId: string): MessageAction[] {
  if (message.status !== "sent" || message.kind === "call" || describeMissing(message)) return [];
  if (message.senderId !== ownId) return ["reply"];
  return message.kind === "text" ? ["reply", "edit", "delete"] : ["reply", "delete"];
}

/** Cuplikan pesan terakhir di daftar chat. */
export function previewOf({ conversation, last }: Chat, ownId: string): string {
  // Di perangkat baru, daftar chat datang lebih dulu daripada pesannya.
  if (!last) return conversation.lastSeq > 0 ? "Memuat pesan" : "Belum ada pesan";
  if (last.status === "failed") return "Gagal terkirim";
  if (last.kind === "system") return describeEvent(last, conversation, ownId);
  if (last.kind === "call") return callRecordOf(last, ownId)?.text ?? "Panggilan";
  const text = describeContent(last);
  if (last.senderId === ownId) return `Kamu: ${text}`;
  return conversation.type === "group"
    ? `${senderNameOf(conversation, last.senderId)}: ${text}`
    : text;
}
