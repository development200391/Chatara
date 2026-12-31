import { currentMembers } from "./group.ts";
import type { LocalStore } from "./store.ts";
import { listChangedPeople } from "./trust.ts";

/** Isi satu layar chat: `limit` pesan terbaru, ditambah yang belum terkirim. */
export async function readRoom(store: LocalStore, id: string, limit: number) {
  // Diminta satu lebih banyak, untuk tahu apakah di perangkat ini masih ada yang lebih lama.
  const found = await store.listMessages(id, limit + 1);
  const hasMoreHere = found.filter((message) => message.status === "sent").length > limit;
  const messages = hasMoreHere ? found.slice(1) : found;
  const targets = await store.findMessages(messages.flatMap(({ targetId }) => targetId ?? []));
  const conversation = await store.getConversation(id);
  const memberIds = conversation ? currentMembers(conversation).map((member) => member.id) : [];
  return {
    limit,
    /** `undefined` kalau percakapannya tidak ada di perangkat ini. */
    conversation,
    /** Anggota yang kode keamanannya berubah, dan pengguna belum tahu. */
    changedIds: await listChangedPeople(store.keys, memberIds),
    messages,
    /** Pesan yang dibalas, juga yang lebih lama dari `messages`. */
    targets: new Map(targets.map((target) => [target.id, target])),
    /** Masih ada pesan lama yang bisa ditampilkan tanpa jaringan. */
    hasMoreHere,
  };
}
