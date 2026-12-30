import {
  addNewerPage,
  addOlderPage,
  type Change,
  type LocalConversation,
  type LocalMessage,
  type LocalStore,
  latestOf,
  mergeConversation,
  newestFirst,
  receiveMessage,
} from "@chatara/client-core";
import Dexie, { type Table } from "dexie";

const PREFIX = "chatara-";

/** Penyimpanan chat di IndexedDB. Perubahan dari tab lain ikut terlihat. */
export function openStore(userId: string): LocalStore {
  const db = new Dexie(PREFIX + userId);
  db.version(1).stores({
    conversations: "id",
    // Pesan yang belum terkirim tidak punya `seq`, jadi tidak ikut di indeks kedua.
    messages: "id, [conversationId+seq], status",
  });
  const conversations: Table<LocalConversation, string> = db.table("conversations");
  const messages: Table<LocalMessage, string> = db.table("messages");

  const transaction = <T>(task: () => Promise<T>) =>
    db.transaction("rw", conversations, messages, task);

  /** Membaca percakapan dan menyimpan perubahannya dalam satu transaksi. */
  const update = (id: string, rule: (known: LocalConversation | undefined) => Change | undefined) =>
    transaction(async () => {
      const change = rule(await conversations.get(id));
      if (!change) return false;
      await messages.bulkPut(change.messages);
      await conversations.put(change.conversation);
      return true;
    });

  const unsent = (conversationId: string) =>
    messages
      .where("status")
      .anyOf("pending", "failed")
      .filter((message) => message.conversationId === conversationId)
      .sortBy("id");

  const newest = (conversationId: string, fromSeq: number, limit: number) =>
    messages
      .where("[conversationId+seq]")
      .between([conversationId, fromSeq], [conversationId, Dexie.maxKey])
      .reverse()
      .limit(limit)
      .toArray();

  return {
    saveConversations: (list) =>
      transaction(async () => {
        for (const conversation of list) {
          const known = await conversations.get(conversation.id);
          await conversations.put(mergeConversation(known, conversation));
        }
      }),

    getConversation: (id) => conversations.get(id),

    receive: (message) => update(message.conversationId, (known) => receiveMessage(known, message)),

    async saveNewer(conversationId, page) {
      await update(conversationId, (known) => addNewerPage(known, page));
    },

    async saveOlder(conversationId, page) {
      await update(conversationId, (known) => addOlderPage(known, page));
    },

    addPending: async (message) => {
      await messages.add(message);
    },

    listPending: () => messages.where("status").equals("pending").sortBy("id"),

    setStatus: (id, status) =>
      transaction(async () => {
        const message = await messages.get(id);
        if (message && message.status !== "sent") await messages.update(id, { status });
      }),

    countUnsent: () => messages.where("status").anyOf("pending", "failed").count(),

    async listChats() {
      const chats = await Promise.all(
        (await conversations.toArray()).map(async (conversation) => ({
          conversation,
          last: latestOf(
            (await newest(conversation.id, 0, 1)).at(0),
            (await unsent(conversation.id)).at(-1),
          ),
        })),
      );
      return newestFirst(chats);
    },

    async listMessages(conversationId, limit) {
      const firstSeq = (await conversations.get(conversationId))?.firstSeq ?? 0;
      const sent = await newest(conversationId, firstSeq, limit);
      return [...sent.reverse(), ...(await unsent(conversationId))];
    },

    close: () => db.close(),
  };
}

export async function countUnsent(userId: string): Promise<number> {
  const store = openStore(userId);
  try {
    return await store.countUnsent();
  } finally {
    store.close();
  }
}

/** Dipanggil saat keluar, supaya riwayat chat tidak tertinggal di browser ini. */
export async function deleteStores() {
  const names = await Dexie.getDatabaseNames();
  await Promise.all(
    names.filter((name) => name.startsWith(PREFIX)).map((name) => Dexie.delete(name)),
  );
}
