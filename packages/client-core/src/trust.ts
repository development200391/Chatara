import type { KeyOwner, Message } from "@chatara/shared";
import type { KeyStore } from "./keyring.ts";

/** Kunci akun seseorang yang pernah terlihat. */
interface KnownPerson {
  accountKey: string;
  former: string[];
  /** Kapan berubahnya, dalam milidetik. Kosong kalau pengguna sudah diberi tahu. */
  changedAt?: number;
}

// Tidak tersegel, jadi tetap berlaku walau kunci perangkatnya berganti.
const PREFIX = "person:";

/** Apakah catatan ini memengaruhi yang tampil di layar. */
export const isPersonKey = (name: string) => name.startsWith(PREFIX);

async function find(store: KeyStore, userId: string): Promise<KnownPerson | undefined> {
  const saved = await store.read(PREFIX + userId);
  return saved && JSON.parse(saved);
}
const save = (store: KeyStore, userId: string, person: KnownPerson) =>
  store.write({ [PREFIX + userId]: JSON.stringify(person) });

/** Kunci akun yang terakhir terlihat. */
export const knownAccountKey = async (store: KeyStore, userId: string) =>
  (await find(store, userId))?.accountKey;

/**
 * Mencatat kunci akun orang ini, supaya perubahannya ketahuan. Dengan `mayBeFormer`, yang lama
 * tidak dianggap perubahan: kirimannya bisa saja dibuat sebelum kuncinya diganti.
 */
export async function rememberPerson(
  store: KeyStore,
  { userId, accountKey }: KeyOwner,
  mayBeFormer = false,
) {
  const known = await find(store, userId);
  if (known?.accountKey === accountKey) return;
  if (mayBeFormer && known?.former.includes(accountKey)) return;
  const former = known ? [...known.former, known.accountKey] : [];
  await save(store, userId, { accountKey, former, ...(known && { changedAt: Date.now() }) });
}

/** Ditambahkan perangkat ini ke isi pesan yang dikunci dengan kunci akun yang sudah diganti. */
export const OLD_KEY = { oldKey: true };

/**
 * Pengirimnya sudah punya kunci akun lain saat pesan ini dibuka. Biasanya hanya pesan lama, tetapi
 * bisa juga dari orang yang memegang HP lamanya.
 */
export function hasOldKey({ payload }: Pick<Message, "payload">): boolean {
  try {
    return JSON.parse(payload).oldKey === true;
  } catch {
    return false;
  }
}

/** Yang kunci akunnya berubah, dan pengguna belum tahu. */
export async function listChangedPeople(store: KeyStore, userIds: string[]): Promise<string[]> {
  const people = await Promise.all(userIds.map((userId) => find(store, userId)));
  return userIds.filter((_, index) => people[index]?.changedAt !== undefined);
}

/** Dipanggil setelah pengguna melihat pemberitahuannya. */
export const acceptChangedPeople = (store: KeyStore, userIds: string[]) =>
  store.exclusive(async () => {
    for (const userId of userIds) {
      const { changedAt, ...person } = (await find(store, userId)) ?? {};
      if (changedAt !== undefined) await save(store, userId, person as KnownPerson);
    }
  });
