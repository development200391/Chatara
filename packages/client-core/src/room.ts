import type { LocalStore } from "./store.ts";

/** Isi satu layar chat: `limit` pesan terbaru, ditambah yang belum terkirim. */
export async function readRoom(store: LocalStore, id: string, limit: number) {
  // Diminta satu lebih banyak, untuk tahu apakah di perangkat ini masih ada yang lebih lama.
  const found = await store.listMessages(id, limit + 1);
  const hasMoreHere = found.filter((message) => message.status === "sent").length > limit;
  return {
    limit,
    /** `undefined` kalau percakapannya tidak ada di perangkat ini. */
    conversation: await store.getConversation(id),
    messages: hasMoreHere ? found.slice(1) : found,
    /** Masih ada pesan lama yang bisa ditampilkan tanpa jaringan. */
    hasMoreHere,
  };
}
