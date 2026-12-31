import { normalizePhone } from "@chatara/shared";
import { ApiFailure } from "./api.ts";
import type { Friend } from "./contacts.ts";
import { compareNames, hasAccount, nameOf } from "./group.ts";
import { partnerOf } from "./labels.ts";
import type { Chat } from "./store.ts";

/** Untuk memastikan pengguna memang bermaksud mengubah akunnya sendiri. */
export const isOwnPhone = (value: string, ownPhone: string) => normalizePhone(value) === ownPhone;

/** Nomor orang lain dari isian pengguna. Gagal dengan pesan yang bisa langsung ditampilkan. */
export function parseOtherPhone(value: string, ownPhone: string): string {
  const phone = normalizePhone(value);
  if (!phone) {
    throw new ApiFailure("invalid_request", "Nomornya belum benar. Contoh: 0812 3456 7890.");
  }
  if (phone === ownPhone) throw new ApiFailure("invalid_request", "Itu nomormu sendiri.");
  return phone;
}

/**
 * Orang yang bisa diajak ke grup: lawan chat 1-on-1 dan teman dari kontak, urut abjad. Yang
 * diblokir tidak ikut.
 */
export function peopleFrom(chats: Chat[], friends: Friend[], ownId: string): Friend[] {
  const people = new Map(friends.map((friend) => [friend.user.id, friend]));
  for (const { conversation } of chats) {
    const user = partnerOf(conversation, ownId);
    if (!user || !hasAccount(user)) continue;
    if (conversation.isBlocked) people.delete(user.id);
    // Nama di buku kontak didahulukan.
    else if (!people.has(user.id)) people.set(user.id, { user, contactName: nameOf(user) });
  }
  return [...people.values()].sort((a, b) => compareNames(a.contactName, b.contactName));
}
