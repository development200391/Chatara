import {
  addNewerPage,
  addOlderPage,
  addReceipt,
  type Change,
  countsAsUnread,
  type LocalConversation,
  type LocalMessage,
  type LocalStore,
  latestOf,
  mergeConversation,
  newestFirst,
  readSeqOf,
  receiveMessage,
  replacedPhotos,
  type UnsentStatus,
  updateMember,
} from "@chatara/client-core";
import Dexie, { type Table } from "dexie";

const PREFIX = "chatara-";
const UNSENT: UnsentStatus[] = ["uploading", "pending", "failed"];

/** Foto dan file yang sudah ada di browser ini. */
export interface StoredFiles {
  get(id: string): Promise<Blob | undefined>;
  save(id: string, blob: Blob): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface WebStore extends LocalStore {
  files: StoredFiles;
}

/** Penyimpanan chat di IndexedDB. Perubahan dari tab lain ikut terlihat. */
export function openStore(userId: string): WebStore {
  const db = new Dexie(PREFIX + userId);
  db.version(1).stores({
    conversations: "id",
    // Pesan yang belum terkirim tidak punya `seq`, jadi tidak ikut di indeks kedua.
    messages: "id, [conversationId+seq], status",
  });
  db.version(2).stores({ files: "id" });
  const conversations: Table<LocalConversation, string> = db.table("conversations");
  const messages: Table<LocalMessage, string> = db.table("messages");
  const files: Table<{ id: string; blob: Blob }, string> = db.table("files");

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
      .anyOf(UNSENT)
      .filter((message) => message.conversationId === conversationId)
      .sortBy("id");

  const countUnread = (conversation: LocalConversation) =>
    messages
      .where("[conversationId+seq]")
      .between(
        [conversation.id, readSeqOf(conversation, userId)],
        [conversation.id, Dexie.maxKey],
        false,
      )
      .filter((message) => countsAsUnread(message, userId))
      .count();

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
        const replaced: string[] = [];
        for (const conversation of list) {
          const known = await conversations.get(conversation.id);
          const next = mergeConversation(known, conversation);
          await conversations.put(next);
          replaced.push(...replacedPhotos(known, next));
        }
        return replaced;
      }),

    saveUser: (user) =>
      transaction(async () => {
        const replaced: string[] = [];
        for (const known of await conversations.toArray()) {
          const next = updateMember(known, user);
          if (!next) continue;
          await conversations.put(next);
          replaced.push(...replacedPhotos(known, next));
        }
        return replaced;
      }),

    saveReceipts: (receipts) =>
      transaction(async () => {
        for (const receipt of receipts) {
          const next = addReceipt(await conversations.get(receipt.conversationId), receipt);
          if (next) await conversations.put(next);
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

    listOutbox: () => messages.where("status").anyOf("uploading", "pending").sortBy("id"),

    setStatus: (id, status) =>
      transaction(async () => {
        const message = await messages.get(id);
        if (message && message.status !== "sent") await messages.update(id, { status });
      }),

    removeUnsent: (id) =>
      transaction(async () => {
        const status = (await messages.get(id))?.status;
        if (status !== "uploading" && status !== "failed") return false;
        await messages.delete(id);
        return true;
      }),

    countUnsent: () => messages.where("status").anyOf(UNSENT).count(),

    async listChats() {
      const chats = await Promise.all(
        (await conversations.toArray()).map(async (conversation) => ({
          conversation,
          last: latestOf(
            (await newest(conversation.id, 0, 1)).at(0),
            (await unsent(conversation.id)).at(-1),
          ),
          unread: await countUnread(conversation),
        })),
      );
      return newestFirst(chats);
    },

    async listMessages(conversationId, limit) {
      const firstSeq = (await conversations.get(conversationId))?.firstSeq ?? 0;
      const sent = await newest(conversationId, firstSeq, limit);
      return [...sent.reverse(), ...(await unsent(conversationId))];
    },

    files: {
      get: async (id) => (await files.get(id))?.blob,
      async save(id, blob) {
        await files.put({ id, blob });
      },
      remove: (id) => files.delete(id),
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
