import { type Attachment, unpackFile } from "./file.ts";
import { describeEvent, nameOf, senderNameOf } from "./group.ts";
import type { Chat, LocalConversation, LocalMessage } from "./store.ts";
import { unpackText } from "./text.ts";

/** Lawan bicara di chat 1-on-1. */
export const partnerOf = ({ type, members }: LocalConversation, ownId: string) =>
  type === "direct" ? members.find((member) => member.id !== ownId) : undefined;

export const titleOf = (conversation: LocalConversation, ownId: string) => {
  const partner = partnerOf(conversation, ownId);
  return conversation.title ?? (partner ? nameOf(partner) : "Chat");
};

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

function describeContent(message: LocalMessage): string {
  const file = unpackFile(message);
  return file ? describeFile(file) : (unpackText(message.payload) ?? "Pesan");
}

/** Cuplikan pesan terakhir di daftar chat. */
export function previewOf({ conversation, last }: Chat, ownId: string): string {
  // Di perangkat baru, daftar chat datang lebih dulu daripada pesannya.
  if (!last) return conversation.lastSeq > 0 ? "Memuat pesan" : "Belum ada pesan";
  if (last.status === "failed") return "Gagal terkirim";
  if (last.kind === "system") return describeEvent(last, conversation, ownId);
  const text = describeContent(last);
  if (last.senderId === ownId) return `Kamu: ${text}`;
  return conversation.type === "group"
    ? `${senderNameOf(conversation, last.senderId)}: ${text}`
    : text;
}
