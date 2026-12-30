import { type Friend, friendsOf, namesByPhone } from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { Contact, ContactField } from "expo-contacts";
import { api } from "../api.ts";

const HOUR = 60 * 60 * 1000;

let last: { phones: string; at: number; users: Promise<User[]> } | undefined;

/** Selama nomor di buku kontak tidak berubah, server cukup ditanya sekali per jam. */
function match(phones: string[], fresh: boolean): Promise<User[]> {
  const key = phones.join();
  if (!fresh && last?.phones === key && Date.now() - last.at < HOUR) return last.users;

  const users = api.matchContacts(phones);
  last = { phones: key, at: Date.now(), users };
  users.catch(() => {
    last = undefined;
  });
  return users;
}

/** Mencari teman dari buku kontak HP. Izin kontaknya harus sudah diberikan. */
export async function findFriends(ownPhone: string, fresh: boolean): Promise<Friend[]> {
  const found = await Contact.getAllDetails([ContactField.FULL_NAME, ContactField.PHONES]);
  const contacts = found.map(({ fullName, phones }) => ({
    name: fullName ?? "",
    phones: phones.map((phone) => phone.number ?? ""),
  }));
  const names = namesByPhone(contacts, ownPhone);
  return friendsOf(await match([...names.keys()], fresh), names);
}
