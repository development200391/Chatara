import { formatPhone, type User } from "@chatara/shared";
import type { LocalConversation, LocalMessage } from "./store.ts";
import { unpackText } from "./text.ts";

const nameOf = (user: User) => user.name ?? formatPhone(user.phone);

/** Lawan bicara di chat 1-on-1. */
export const partnerOf = (conversation: LocalConversation, ownId: string) =>
  conversation.members.find((member) => member.id !== ownId);

export const titleOf = (conversation: LocalConversation, ownId: string) => {
  const partner = partnerOf(conversation, ownId);
  return conversation.title ?? (partner ? nameOf(partner) : "Chat");
};

/** Huruf di dalam avatar, sampai ada foto profil di Tahap 3. */
export const initialOf = (name: string) => (name.match(/\p{L}/u)?.[0] ?? "#").toUpperCase();

/** Cuplikan pesan terakhir di daftar chat. */
export function previewOf(message: LocalMessage | undefined, ownId: string): string {
  if (!message) return "Belum ada pesan";
  if (message.status === "failed") return "Gagal terkirim";
  const text = unpackText(message.payload) ?? "Pesan";
  return message.senderId === ownId ? `Kamu: ${text}` : text;
}
