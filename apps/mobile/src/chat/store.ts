import {
  acceptMembers,
  addNewerPage,
  addOlderPage,
  addReceipt,
  arrangeChats,
  type Change,
  createLock,
  erasedBy,
  isPersonKey,
  type LocalConversation,
  type LocalMessage,
  type LocalStore,
  latestOf,
  readSeqOf,
  receiveMessage,
  replacedPhotos,
  startGroup,
  unpackFile,
  updateConversation,
  updateMember,
  withChanges,
} from "@chatara/client-core";
import type { Message } from "@chatara/shared";

type Value = string | number | null;

/** Bagian dari `expo-sqlite` yang dipakai di sini. Di tes digantikan SQLite milik Node. */
export interface Database {
  execSync(source: string): void;
  runSync(source: string, params: Value[]): unknown;
  getAllSync<Row>(source: string, params: Value[]): Row[];
  withTransactionSync(task: () => void): void;
  closeSync(): void;
}

export interface SqliteStore extends LocalStore {
  /** Dipanggil setiap ada yang berubah. Hasilnya fungsi untuk berhenti. */
  subscribe(callback: () => void): () => void;
}

interface MessageRow extends Omit<LocalMessage, "seq"> {
  seq: number | null;
}

/** Yang baru ditambahkan di akhir, dan yang sudah ada tidak boleh diubah. */
const migrations = [
  `CREATE TABLE conversations (id TEXT PRIMARY KEY, data TEXT NOT NULL);
   CREATE TABLE messages (
     id TEXT PRIMARY KEY,
     conversationId TEXT NOT NULL,
     seq INTEGER,
     senderId TEXT NOT NULL,
     kind TEXT NOT NULL,
     enc INTEGER NOT NULL,
     payload TEXT NOT NULL,
     createdAt TEXT NOT NULL,
     status TEXT NOT NULL
   );
   CREATE INDEX messages_by_seq ON messages (conversationId, seq);
   CREATE INDEX messages_unsent ON messages (id) WHERE status <> 'sent';`,
  `ALTER TABLE messages ADD COLUMN targetId TEXT;
   CREATE INDEX messages_by_target ON messages (targetId) WHERE targetId IS NOT NULL;`,
  "CREATE TABLE keys (name TEXT PRIMARY KEY, value TEXT NOT NULL);",
  "CREATE INDEX messages_locked ON messages (id) WHERE enc <> 0 AND payload <> '';",
];

/** Pesan yang tampil sendiri. Edit dan hapus hanya mengubah pesan lain. */
const isShown = "kind NOT IN ('edit', 'delete')";
/** Aturannya sama dengan `isLocked`. */
const isLocked = "enc <> 0 AND payload <> ''";
const marksFor = (values: unknown[]) => values.map(() => "?").join(", ");

function migrate(db: Database) {
  db.execSync("PRAGMA journal_mode = WAL");
  const version = db.getAllSync<{ user_version: number }>("PRAGMA user_version", [])[0];
  const pending = migrations.slice(version?.user_version ?? 0);
  if (pending.length === 0) return;
  db.withTransactionSync(() => {
    for (const migration of pending) db.execSync(migration);
    db.execSync(`PRAGMA user_version = ${migrations.length}`);
  });
}

const toMessage = ({ seq, ...message }: MessageRow): LocalMessage =>
  seq === null ? message : { ...message, seq };

/**
 * Penyimpanan chat di SQLite. Semua perintahnya langsung (sync), jadi satu transaksi
 * tidak pernah tercampur perintah lain. Datanya sedikit, jadi tampilan tidak tersendat.
 */
export function createSqliteStore(db: Database, userId: string): SqliteStore {
  migrate(db);

  const listeners = new Set<() => void>();
  /** Menjalankan perubahan dalam satu transaksi, lalu memberi tahu tampilan. */
  function write(task: () => void) {
    db.withTransactionSync(task);
    for (const listener of listeners) listener();
  }

  function findConversation(id: string): LocalConversation | undefined {
    const [row] = db.getAllSync<{ data: string }>("SELECT data FROM conversations WHERE id = ?", [
      id,
    ]);
    return row && JSON.parse(row.data);
  }

  const allConversations = () =>
    db
      .getAllSync<{ data: string }>("SELECT data FROM conversations", [])
      .map((row): LocalConversation => JSON.parse(row.data));

  function putConversation(conversation: LocalConversation) {
    db.runSync("INSERT OR REPLACE INTO conversations (id, data) VALUES (?, ?)", [
      conversation.id,
      JSON.stringify(conversation),
    ]);
  }

  function insertMessage(message: LocalMessage, orReplace = "") {
    const { id, conversationId, seq = null, senderId, kind, targetId, enc, payload } = message;
    const { createdAt, status } = message;
    db.runSync(
      `INSERT ${orReplace} INTO messages
         (id, conversationId, seq, senderId, kind, targetId, enc, payload, createdAt, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, conversationId, seq, senderId, kind, targetId, enc, payload, createdAt, status],
    );
  }

  function put({ conversation, messages }: Change) {
    for (const message of messages) insertMessage(message, "OR REPLACE");
    putConversation(conversation);
  }

  /** Aturannya sama dengan `countsAsUnread`, tetapi dihitung tanpa mengambil isi pesannya. */
  function countUnread(conversation: LocalConversation) {
    const [row] = db.getAllSync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM messages
       WHERE conversationId = ? AND seq > ? AND senderId <> ? AND kind <> 'system' AND ${isShown}
         AND (kind <> 'call' OR json_extract(payload, '$.outcome') IN ('missed', 'busy'))`,
      [conversation.id, readSeqOf(conversation, userId), userId],
    );
    return row?.count ?? 0;
  }

  const listMessages = (condition: string, params: Value[]) =>
    db.getAllSync<MessageRow>(`SELECT * FROM messages WHERE ${condition}`, params).map(toMessage);

  /** Yang ID-nya sudah ada di HP ini. */
  function findExisting(messages: Message[]) {
    const ids = messages.map(({ id }) => id);
    return listMessages(`id IN (${marksFor(ids)})`, ids);
  }

  /** Menerapkan edit dan hapus ke pesan yang ditujunya. */
  function resolve(found: LocalMessage[]) {
    const ids = found.map(({ id }) => id);
    return withChanges(found, listMessages(`targetId IN (${marksFor(ids)})`, ids));
  }

  return {
    async saveConversations(conversations, notes = []) {
      const replaced: string[] = [];
      const existing = findExisting(notes);
      write(() => {
        for (const conversation of conversations) {
          const known = findConversation(conversation.id);
          const change = updateConversation(known, conversation, notes, existing);
          put(change);
          replaced.push(...replacedPhotos(known, change.conversation));
        }
      });
      return replaced;
    },

    async acceptMembers(id, ids) {
      const known = findConversation(id);
      if (known) write(() => putConversation(acceptMembers(known, ids)));
    },

    async startGroup(group) {
      const known = findConversation(group.id);
      write(() => putConversation(startGroup(known, group)));
    },

    async saveUser(user) {
      const replaced: string[] = [];
      write(() => {
        for (const known of allConversations()) {
          const next = updateMember(known, user);
          if (!next) continue;
          putConversation(next);
          replaced.push(...replacedPhotos(known, next));
        }
      });
      return replaced;
    },

    async saveReceipts(receipts) {
      write(() => {
        for (const receipt of receipts) {
          const next = addReceipt(findConversation(receipt.conversationId), receipt);
          if (next) putConversation(next);
        }
      });
    },

    async getConversation(id) {
      return findConversation(id);
    },

    async receive(message) {
      const known = findConversation(message.conversationId);
      const change = receiveMessage(known, message, findExisting([message]));
      if (change) write(() => put(change));
      return change !== undefined;
    },

    async saveNewer(conversationId, page) {
      const known = findConversation(conversationId);
      const change = addNewerPage(known, page, findExisting(page.messages));
      write(() => put(change));
    },

    async saveOlder(conversationId, page) {
      const known = findConversation(conversationId);
      const change = addOlderPage(known, page, findExisting(page.messages));
      if (change) write(() => put(change));
    },

    async erase(deletes) {
      const ids = deletes.map(({ targetId }) => targetId);
      const marks = marksFor(ids);
      const found = listMessages(`id IN (${marks}) OR targetId IN (${marks})`, [...ids, ...ids]);
      const erased = found.filter(erasedBy(deletes));
      write(() => {
        for (const { id } of erased) {
          db.runSync("UPDATE messages SET payload = '' WHERE id = ?", [id]);
        }
      });
      return erased.flatMap((message) => unpackFile(message)?.id ?? []);
    },

    async listLocked() {
      return listMessages(isLocked, []);
    },

    async unlock(opened) {
      if (opened.length === 0) return;
      write(() => {
        for (const { id, enc, payload } of opened) {
          const sql = `UPDATE messages SET enc = ?, payload = ? WHERE id = ? AND ${isLocked}`;
          db.runSync(sql, [enc, payload, id]);
        }
      });
    },

    async addPending(message) {
      write(() => insertMessage(message));
    },

    async listOutbox() {
      return listMessages("status IN ('uploading', 'pending') ORDER BY id", []);
    },

    async setStatus(id, status, payload) {
      const sql = `UPDATE messages SET status = ?, payload = COALESCE(?, payload)
                   WHERE id = ? AND status <> 'sent'`;
      write(() => db.runSync(sql, [status, payload ?? null, id]));
    },

    async removeUnsent(id) {
      const isRemovable = "id = ? AND status IN ('uploading', 'failed')";
      if (listMessages(isRemovable, [id]).length === 0) return false;
      write(() => db.runSync(`DELETE FROM messages WHERE ${isRemovable}`, [id]));
      return true;
    },

    async countUnsent() {
      return listMessages("status <> 'sent'", []).length;
    },

    async listChats() {
      const byConversation = (messages: LocalMessage[]) =>
        new Map(messages.map((message) => [message.conversationId, message]));
      const sent = byConversation(
        listMessages(
          `id IN (SELECT (
             SELECT id FROM messages
             WHERE conversationId = conversations.id AND seq IS NOT NULL AND ${isShown}
             ORDER BY seq DESC LIMIT 1
           ) FROM conversations)`,
          [],
        ),
      );
      // Map menyimpan yang terakhir, jadi yang tersisa adalah yang paling baru ditulis.
      const unsent = byConversation(
        listMessages(`status <> 'sent' AND ${isShown} ORDER BY id`, []),
      );
      const conversations = allConversations();
      const latest = byConversation(
        resolve(conversations.flatMap(({ id }) => latestOf(sent.get(id), unsent.get(id)) ?? [])),
      );
      return arrangeChats(
        conversations.map((conversation) => ({
          conversation,
          last: latest.get(conversation.id),
          unread: countUnread(conversation),
        })),
      );
    },

    async listMessages(conversationId, limit) {
      const firstSeq = findConversation(conversationId)?.firstSeq ?? 0;
      const sent = listMessages(
        `conversationId = ? AND seq >= ? AND ${isShown} ORDER BY seq DESC LIMIT ?`,
        [conversationId, firstSeq, limit],
      );
      const unsent = listMessages(
        `conversationId = ? AND status <> 'sent' AND ${isShown} ORDER BY id`,
        [conversationId],
      );
      return [...resolve(sent.reverse()), ...unsent];
    },

    async findMessages(ids) {
      return resolve(listMessages(`id IN (${marksFor(ids)})`, ids));
    },

    keys: {
      exclusive: createLock(),
      async read(name) {
        const sql = "SELECT value FROM keys WHERE name = ?";
        return db.getAllSync<{ value: string }>(sql, [name])[0]?.value;
      },
      async write(entries) {
        const save = () => {
          for (const entry of Object.entries(entries)) {
            db.runSync("INSERT OR REPLACE INTO keys (name, value) VALUES (?, ?)", entry);
          }
        };
        // Kunci lainnya tidak ada di layar, jadi tampilannya tidak perlu dibaca ulang.
        if (Object.keys(entries).some(isPersonKey)) write(save);
        else db.withTransactionSync(save);
      },
    },

    close: () => db.closeSync(),

    subscribe(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
}
