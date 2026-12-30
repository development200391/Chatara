import { normalizePhone } from "@chatara/shared";
import { ApiFailure } from "./api.ts";
import type { Friend } from "./contacts.ts";
import { compareNames, nameOf } from "./group.ts";
import { partnerOf } from "./labels.ts";
import type { Chat } from "./store.ts";

/** Nomor orang lain dari isian pengguna. Gagal dengan pesan yang bisa langsung ditampilkan. */
export function parseOtherPhone(value: string, ownPhone: string): string {
  const phone = normalizePhone(value);
  if (!phone) {
    throw new ApiFailure("invalid_request", "Nomornya belum benar. Contoh: 0812 3456 7890.");
  }
  if (phone === ownPhone) throw new ApiFailure("invalid_request", "Itu nomormu sendiri.");
  return phone;
}

/** Orang yang bisa diajak ke grup: lawan chat 1-on-1 dan teman dari kontak, urut abjad. */
export function peopleFrom(chats: Chat[], friends: Friend[], ownId: string): Friend[] {
  const people = new Map<string, Friend>();
  for (const { conversation } of chats) {
    const user = partnerOf(conversation, ownId);
    if (user) people.set(user.id, { user, contactName: nameOf(user) });
  }
  // Nama di buku kontak didahulukan.
  for (const friend of friends) people.set(friend.user.id, friend);
  return [...people.values()].sort((a, b) => compareNames(a.contactName, b.contactName));
}
