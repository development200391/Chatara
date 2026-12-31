import {
  acceptMembers,
  addNewerPage,
  addOlderPage,
  addReceipt,
  arrangeChats,
  type Change,
  countsAsUnread,
  erasedBy,
  isLocked,
  type LocalConversation,
  type LocalMessage,
  type LocalStore,
  latestOf,
  readSeqOf,
  receiveMessage,
  replacedPhotos,
  startGroup,
  type UnsentStatus,
  unpackFile,
  updateConversation,
  updateMember,
  withChanges,
} from "@chatara/client-core";
import { isChangeKind, type Message } from "@chatara/shared";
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
  /** File di dalam pesan. */
  files: StoredFiles;
  /** Foto profil dan foto grup. */
  photos: StoredFiles;
}

const createFolder = (table: Table<{ id: string; blob: Blob }, string>): StoredFiles => ({
  get: async (id) => (await table.get(id))?.blob,
  async save(id, blob) {
    await table.put({ id, blob });
  },
  remove: (id) => table.delete(id),
});

/** Penyimpanan chat di IndexedDB. Perubahan dari tab lain ikut terlihat. */
export function openStore(userId: string): WebStore {
  const name = PREFIX + userId;
  const db = new Dexie(name);
  db.version(1).stores({
    conversations: "id",
    // Pesan yang belum terkirim tidak punya `seq`, jadi tidak ikut di indeks kedua.
    messages: "id, [conversationId+seq], status",
  });
  db.version(2).stores({ files: "id" });
  db.version(3).stores({ messages: "id, [conversationId+seq], status, targetId" });
  db.version(4).stores({ keys: "name" });
  db.version(5).stores({ messages: "id, [conversationId+seq], status, targetId, enc" });
  db.version(6).stores({ photos: "id" });
  const conversations: Table<LocalConversation, string> = db.table("conversations");
  const messages: Table<LocalMessage, string> = db.table("messages");
  const keys: Table<{ name: string; value: string }, string> = db.table("keys");

  const transaction = <T>(task: () => Promise<T>) =>
    db.transaction("rw", conversations, messages, task);

  /** Membaca percakapan dan menyimpan perubahannya dalam satu transaksi. */
  const update = (
    id: string,
    received: Message[],
    rule: (known: LocalConversation | undefined, existing: LocalMessage[]) => Change | undefined,
  ) =>
    transaction(async () => {
      const existing = await messages.bulkGet(received.map((message) => message.id));
      const known = await conversations.get(id);
      const change = rule(
        known,
        existing.filter((message) => message !== undefined),
      );
      if (!change) return undefined;
      await messages.bulkPut(change.messages);
      await conversations.put(change.conversation);
      return replacedPhotos(known, change.conversation);
    });

  /** Menerapkan edit dan hapus ke pesan yang ditujunya. */
  async function resolve(found: LocalMessage[]) {
    if (found.length === 0) return found;
    const ids = found.map((message) => message.id).sort();
    // ID-nya berurutan menurut waktu. Satu rentang jauh lebih cepat daripada mencarinya satu per
    // satu, dan yang bukan tujuannya tidak berpengaruh.
    const changes = await messages
      .where("targetId")
      .between(ids[0], ids.at(-1), true, true)
      .toArray();
    return withChanges(found, changes);
  }

  const unsent = (conversationId: string) =>
    messages
      .where("status")
      .anyOf(UNSENT)
      .filter((message) => message.conversationId === conversationId && !isChangeKind(message.kind))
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
      .filter((message) => !isChangeKind(message.kind))
      .limit(limit)
      .toArray();

  return {
    saveConversations: (list, notes = []) =>
      transaction(async () => {
        const replaced: string[] = [];
        for (const conversation of list) {
          const photos = await update(conversation.id, notes, (known, existing) =>
            updateConversation(known, conversation, notes, existing),
          );
          replaced.push(...(photos ?? []));
        }
        return replaced;
      }),

    acceptMembers: (id, ids) =>
      transaction(async () => {
        const known = await conversations.get(id);
        if (known) await conversations.put(acceptMembers(known, ids));
      }),

    startGroup: (group) =>
      transaction(async () => {
        await conversations.put(startGroup(await conversations.get(group.id), group));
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

    async receive(message) {
      const saved = await update(message.conversationId, [message], (known, existing) =>
        receiveMessage(known, message, existing),
      );
      return saved !== undefined;
    },

    async saveNewer(conversationId, page) {
      await update(conversationId, page.messages, (known, existing) =>
        addNewerPage(known, page, existing),
      );
    },

    async saveOlder(conversationId, page) {
      await update(conversationId, page.messages, (known, existing) =>
        addOlderPage(known, page, existing),
      );
    },

    erase: (deletes) =>
      transaction(async () => {
        const ids = deletes.flatMap(({ targetId }) => targetId ?? []);
        const targets = await messages.where("id").anyOf(ids).toArray();
        const changes = await messages.where("targetId").anyOf(ids).toArray();
        const erased = [...targets, ...changes].filter(erasedBy(deletes));
        await messages.bulkPut(erased.map((message) => ({ ...message, payload: "" })));
        return erased.flatMap((message) => unpackFile(message)?.id ?? []);
      }),

    listLocked: () => messages.where("enc").above(0).filter(isLocked).toArray(),

    unlock: (opened) =>
      transaction(async () => {
        for (const { id, enc, payload } of opened) {
          const known = await messages.get(id);
          if (known && isLocked(known)) await messages.update(id, { enc, payload });
        }
      }),

    addPending: async (message) => {
      await messages.add(message);
    },

    listOutbox: () => messages.where("status").anyOf("uploading", "pending").sortBy("id"),

    setStatus: (id, status, payload) =>
      transaction(async () => {
        const message = await messages.get(id);
        if (!message || message.status === "sent") return;
        await messages.put({ ...message, status, payload: payload ?? message.payload });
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
        (await conversations.toArray()).map(async (conversation) => {
          const last = latestOf(
            (await newest(conversation.id, 0, 1)).at(0),
            (await unsent(conversation.id)).at(-1),
          );
          return {
            conversation,
            last: last && (await resolve([last])).at(0),
            unread: await countUnread(conversation),
          };
        }),
      );
      return arrangeChats(chats);
    },

    async listMessages(conversationId, limit) {
      const firstSeq = (await conversations.get(conversationId))?.firstSeq ?? 0;
      const sent = await newest(conversationId, firstSeq, limit);
      return [...(await resolve(sent.reverse())), ...(await unsent(conversationId))];
    },

    async findMessages(ids) {
      const found = await messages.bulkGet(ids);
      return resolve(found.filter((message) => message !== undefined));
    },

    files: createFolder(db.table("files")),
    photos: createFolder(db.table("photos")),

    keys: {
      exclusive: (task) => navigator.locks.request(name, task),
      read: async (name) => (await keys.get(name))?.value,
      write: (entries) =>
        db.transaction("rw", keys, async () => {
          await keys.bulkPut(Object.entries(entries).map(([name, value]) => ({ name, value })));
        }),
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
