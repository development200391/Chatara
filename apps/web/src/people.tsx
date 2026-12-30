import type { LocalConversation } from "@chatara/client-core";
import { formatPhone, type User } from "@chatara/shared";

export const nameOf = (user: User) => user.name ?? formatPhone(user.phone);

/** Lawan bicara di chat 1-on-1. */
export const partnerOf = (conversation: LocalConversation, ownId: string) =>
  conversation.members.find((member) => member.id !== ownId);

export const titleOf = (conversation: LocalConversation, ownId: string) => {
  const partner = partnerOf(conversation, ownId);
  return conversation.title ?? (partner ? nameOf(partner) : "Chat");
};

/** Huruf pertama nama, sampai ada foto profil di Tahap 3. */
export function Avatar({ name }: { name: string }) {
  const letter = name.match(/\p{L}/u)?.[0] ?? "#";
  return (
    <span className="avatar" aria-hidden="true">
      {letter.toUpperCase()}
    </span>
  );
}
