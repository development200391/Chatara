import { formatPhone, normalizePhone, type User } from "@chatara/shared";

/** Satu orang di buku kontak HP. */
export interface Contact {
  name: string;
  /** Persis seperti yang ditulis pengguna, contoh 0812-3456-7890. */
  phones: string[];
}

/** Kontak yang memakai Chatara. */
export interface Friend {
  /** Nama di buku kontak, bukan nama di profilnya. */
  contactName: string;
  user: User;
}

/** Nama untuk setiap nomor HP di buku kontak. Nomor sendiri dan yang bukan nomor HP dilewati. */
export function namesByPhone(contacts: Contact[], ownPhone: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const { name, phones } of contacts) {
    for (const value of phones) {
      const phone = normalizePhone(value);
      if (phone && phone !== ownPhone && !names.get(phone)) names.set(phone, name);
    }
  }
  return names;
}

// Dibuat sekali. `localeCompare` membuatnya lagi di setiap perbandingan, dan di HP itu lambat.
const { compare } = new Intl.Collator("id");

/** Urut menurut nama di buku kontak. */
export const friendsOf = (users: User[], names: Map<string, string>): Friend[] =>
  users
    .map((user) => ({ user, contactName: names.get(user.phone) || formatPhone(user.phone) }))
    .sort((a, b) => compare(a.contactName, b.contactName));
