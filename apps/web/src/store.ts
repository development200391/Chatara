import type { ChatStore, LocalConversation, LocalMessage } from "@chatara/client-core";
import Dexie, { type Table } from "dexie";

const PREFIX = "chatara-";

export interface Chat {
  conversation: LocalConversation;
  /** Pesan terbaru di perangkat ini, termasuk yang belum terkirim. */
  last: LocalMessage | undefined;
}

export interface WebStore extends ChatStore {
  /** Pesan yang akan hilang kalau penyimpanannya dihapus, termasuk yang gagal terkirim. */
  countUnsent(): Promise<number>;
  /** Semua percakapan, yang terbaru di atas. */
  listChats(): Promise<Chat[]>;
  /** Pesan terbaru sebanyak `limit`, lalu yang belum terkirim. Urut dari yang paling lama. */
  listMessages(conversationId: string, limit: number): Promise<LocalMessage[]>;
  close(): void;
}

function latest(sent: LocalMessage | undefined, unsent: LocalMessage | undefined) {
  if (!sent || !unsent) return sent ?? unsent;
  return unsent.createdAt >= sent.createdAt ? unsent : sent;
}

/** Penyimpanan chat di IndexedDB. Perubahan dari tab lain ikut terlihat. */
export function openStore(userId: string): WebStore {
  const db = new Dexie(PREFIX + userId);
  db.version(1).stores({
    conversations: "id",
    // Pesan yang belum terkirim tidak punya `seq`, jadi tidak ikut di indeks kedua.
    messages: "id, [conversationId+seq], status",
  });
  const conversations: Table<LocalConversation, string> = db.table("conversations");
  const messages: Table<LocalMessage, string> = db.table("messages");

  const change = <T>(task: () => Promise<T>) => db.transaction("rw", conversations, messages, task);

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
      change(async () => {
        for (const conversation of list) {
          const known = await conversations.get(conversation.id);
          await conversations.put({
            ...(known ?? {
              hasOlder: false,
              ...(conversation.lastSeq === 0 && { syncedSeq: 0 }),
            }),
            ...conversation,
            lastSeq: Math.max(conversation.lastSeq, known?.lastSeq ?? 0),
          });
        }
      }),

    getConversation: (id) => conversations.get(id),

    receive: (message) =>
      change(async () => {
        const known = await conversations.get(message.conversationId);
        if (known?.syncedSeq === undefined || message.seq > known.syncedSeq + 1) return false;
        await messages.put({ ...message, status: "sent" });
        await conversations.update(known.id, {
          firstSeq: known.firstSeq ?? message.seq,
          syncedSeq: Math.max(known.syncedSeq, message.seq),
          lastSeq: Math.max(known.lastSeq, message.seq),
        });
        return true;
      }),

    saveNewer: (conversationId, page) =>
      change(async () => {
        const known = await conversations.get(conversationId);
        if (!known) throw new Error("Percakapan belum dikenal");
        const first = page.messages[0]?.seq;
        const last = page.messages.at(-1)?.seq ?? 0;
        if (known.syncedSeq !== undefined && first !== undefined && first > known.syncedSeq + 1) {
          throw new Error("Ada pesan yang terlewat");
        }
        await messages.bulkPut(page.messages.map((message) => ({ ...message, status: "sent" })));
        await conversations.update(conversationId, {
          firstSeq: known.firstSeq ?? first,
          syncedSeq: Math.max(known.syncedSeq ?? 0, last),
          lastSeq: Math.max(known.lastSeq, last),
          hasOlder: known.syncedSeq === undefined ? page.hasMore : known.hasOlder,
        });
      }),

    saveOlder: (conversationId, page) =>
      change(async () => {
        const known = await conversations.get(conversationId);
        const first = page.messages[0]?.seq ?? 0;
        // Tab lain mungkin sudah mengambil lebih jauh.
        if (known?.firstSeq === undefined || first >= known.firstSeq) return;
        await messages.bulkPut(page.messages.map((message) => ({ ...message, status: "sent" })));
        await conversations.update(conversationId, {
          hasOlder: page.hasMore,
          ...(first > 0 && { firstSeq: first }),
        });
      }),

    addPending: async (message) => {
      await messages.add(message);
    },

    listPending: () => messages.where("status").equals("pending").sortBy("id"),

    setStatus: (id, status) =>
      change(async () => {
        const message = await messages.get(id);
        if (message && message.status !== "sent") await messages.update(id, { status });
      }),

    countUnsent: () => messages.where("status").anyOf("pending", "failed").count(),

    async listChats() {
      const chats = await Promise.all(
        (await conversations.toArray()).map(async (conversation) => ({
          conversation,
          last: latest(
            (await newest(conversation.id, 0, 1)).at(0),
            (await unsent(conversation.id)).at(-1),
          ),
        })),
      );
      const timeOf = (chat: Chat) => chat.last?.createdAt ?? "";
      return chats.sort((a, b) => timeOf(b).localeCompare(timeOf(a)));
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
