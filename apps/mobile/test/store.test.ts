import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  A,
  B,
  boundsOf,
  conversation,
  message,
  page,
  pending,
  testKeys,
  testStore,
  USER,
} from "../../../packages/client-core/test/storeContract.ts";
import { createSqliteStore, type Database } from "../src/chat/store.ts";
import { nodeDatabase } from "./nodeDatabase.ts";

const opened: Database[] = [];
const folders: string[] = [];

function open(path?: string) {
  const db = nodeDatabase(path);
  opened.push(db);
  return db;
}

function close(db: Database) {
  opened.splice(opened.indexOf(db), 1);
  db.closeSync();
}

function tempFile() {
  const folder = mkdtempSync(join(tmpdir(), "chatara-"));
  folders.push(folder);
  return join(folder, "chat.db");
}

afterEach(() => {
  for (const db of opened.splice(0)) db.closeSync();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

testStore(() => createSqliteStore(open(), USER));
testKeys(() => createSqliteStore(open(), USER).keys);

describe("penyimpanan kunci", () => {
  test("tetap ada setelah ditutup dan dibuka lagi", async () => {
    const path = tempFile();
    const first = open(path);
    await createSqliteStore(first, USER).keys.write({ account: "a" });
    close(first);
    expect(await createSqliteStore(open(path), USER).keys.read("account")).toBe("a");
  });

  test("satu gagal: tidak ada yang tersimpan", async () => {
    const { keys } = createSqliteStore(open(), USER);
    await keys.write({ account: "lama" });
    const broken = { account: "baru", device: null as unknown as string };
    await expect(keys.write(broken)).rejects.toThrow();
    expect(await keys.read("account")).toBe("lama");
    expect(await keys.read("device")).toBeUndefined();
  });

  test("menulis kunci tidak memberi tahu tampilan", async () => {
    const store = createSqliteStore(open(), USER);
    const listener = vi.fn();
    store.subscribe(listener);
    await store.keys.write({ account: "a" });
    expect(listener).not.toHaveBeenCalled();
  });
});

const version = (db: Database) =>
  db.getAllSync<{ user_version: number }>("PRAGMA user_version", [])[0]?.user_version;

describe("berkas database", () => {
  test("data tetap ada setelah ditutup dan dibuka lagi", async () => {
    const path = tempFile();
    const first = open(path);
    const before = createSqliteStore(first, USER);
    await before.saveConversations([conversation()]);
    await before.receive(message(1));
    await before.addPending(pending("p1"));
    const list = await before.listMessages(A, 10);
    close(first);

    const after = createSqliteStore(open(path), USER);
    expect(await after.listMessages(A, 10)).toEqual(list);
    expect(await boundsOf(after)).toEqual([1, 1, 1, false]);
  });

  test("versi 1 naik ke versi terbaru tanpa kehilangan pesan", async () => {
    const path = tempFile();
    const first = open(path);
    first.execSync(`CREATE TABLE conversations (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, conversationId TEXT NOT NULL, seq INTEGER, senderId TEXT NOT NULL,
        kind TEXT NOT NULL, enc INTEGER NOT NULL, payload TEXT NOT NULL,
        createdAt TEXT NOT NULL, status TEXT NOT NULL
      );
      CREATE INDEX messages_by_seq ON messages (conversationId, seq);
      CREATE INDEX messages_unsent ON messages (id) WHERE status <> 'sent';
      PRAGMA user_version = 1;`);
    const known = { ...conversation(A, 1), syncedSeq: 1, firstSeq: 1, hasOlder: false };
    first.runSync("INSERT INTO conversations VALUES (?, ?)", [A, JSON.stringify(known)]);
    const { id, senderId, payload, createdAt } = message(1);
    first.runSync("INSERT INTO messages VALUES (?, ?, 1, ?, 'text', 0, ?, ?, 'sent')", [
      id,
      A,
      senderId,
      payload,
      createdAt,
    ]);
    close(first);

    const second = open(path);
    const store = createSqliteStore(second, USER);
    expect(version(second)).toBe(4);
    expect(await store.listMessages(A, 10)).toEqual([{ ...message(1), status: "sent" }]);
    await store.receive({ ...message(2), kind: "edit", targetId: id, payload: "baru" });
    expect((await store.listMessages(A, 10)).map((each) => each.payload)).toEqual(["baru"]);
  });

  test("versi 2 naik ke versi terbaru: chat tetap ada dan kunci bisa disimpan", async () => {
    const path = tempFile();
    const first = open(path);
    const before = createSqliteStore(first, USER);
    await before.saveConversations([conversation()]);
    await before.receive(message(1));
    const list = await before.listMessages(A, 10);
    // Dikembalikan ke bentuk versi 2, sebelum ada tabel kunci.
    first.execSync("DROP INDEX messages_locked; DROP TABLE keys; PRAGMA user_version = 2;");
    close(first);

    const second = open(path);
    const after = createSqliteStore(second, USER);
    expect(version(second)).toBe(4);
    expect(await after.listMessages(A, 10)).toEqual(list);
    await after.keys.write({ account: "a" });
    expect(await after.keys.read("account")).toBe("a");
  });

  test("versi 3 naik ke versi 4: pesan terkunci ditemukan", async () => {
    const path = tempFile();
    const first = open(path);
    const before = createSqliteStore(first, USER);
    await before.saveConversations([conversation()]);
    await before.receive(message(1));
    await before.receive({ ...message(2), enc: 1 });
    await before.keys.write({ account: "a" });
    const list = await before.listMessages(A, 10);
    // Dikembalikan ke bentuk versi 3, sebelum ada indeks pesan terkunci.
    first.execSync("DROP INDEX messages_locked; PRAGMA user_version = 3;");
    close(first);

    const second = open(path);
    const after = createSqliteStore(second, USER);
    expect(version(second)).toBe(4);
    expect(await after.listMessages(A, 10)).toEqual(list);
    expect((await after.listLocked()).map((each) => each.seq)).toEqual([2]);
    expect(await after.keys.read("account")).toBe("a");
  });

  test("membuka dua kali tidak mengulang migrasi", async () => {
    const path = tempFile();
    const first = open(path);
    createSqliteStore(first, USER);
    expect(version(first)).toBe(4);
    close(first);

    const second = open(path);
    const exec = vi.spyOn(second, "execSync");
    createSqliteStore(second, USER);
    expect(exec.mock.calls).toEqual([["PRAGMA journal_mode = WAL"]]);
    expect(version(second)).toBe(4);
  });

  test("migrasi yang gagal tidak menyisakan tabel", () => {
    const db = open();
    const failing: Database = {
      ...db,
      execSync(source) {
        if (source.startsWith("PRAGMA user_version =")) throw new Error("disk penuh");
        db.execSync(source);
      },
    };
    expect(() => createSqliteStore(failing, USER)).toThrow("disk penuh");
    expect(version(db)).toBe(0);
    expect(db.getAllSync("SELECT name FROM sqlite_master", [])).toEqual([]);
  });
});

test("subscribe dipanggil setelah setiap perubahan, sampai berhenti", async () => {
  const store = createSqliteStore(open(), USER);
  const listener = vi.fn();
  const unsubscribe = store.subscribe(listener);
  const changes = [
    () => store.saveConversations([conversation(A, 3)]),
    () => store.saveNewer(A, page([2, 3], true)),
    () => store.saveOlder(A, page([1])),
    () => store.receive(message(4)),
    () => store.addPending(pending("p1")),
    () => store.setStatus("p1", "failed"),
    () => store.saveUser({ id: "budi", phone: "+62812", name: null, about: null, avatarKey: null }),
  ];
  for (const [index, change] of changes.entries()) {
    await change();
    expect(listener).toHaveBeenCalledTimes(index + 1);
  }

  // Yang ditolak atau sudah ada tidak mengubah apa pun.
  await store.receive(message(9));
  await store.saveOlder(A, page([1]));
  await expect(store.addPending(pending("p1"))).rejects.toThrow();
  expect(listener).toHaveBeenCalledTimes(changes.length);

  unsubscribe();
  await store.addPending(pending("p2"));
  expect(listener).toHaveBeenCalledTimes(changes.length);
});

describe("kesalahan di tengah transaksi", () => {
  // `payload` NOT NULL, jadi pesan ini gagal disimpan.
  const broken = (seq: number) => ({ ...message(seq), payload: null as unknown as string });

  test("halaman pesan tidak tersimpan sebagian", async () => {
    const store = createSqliteStore(open(), USER);
    await store.saveConversations([conversation(A, 3)]);
    const listener = vi.fn();
    store.subscribe(listener);

    const half = { messages: [message(1), broken(2)], hasMore: false };
    await expect(store.saveNewer(A, half)).rejects.toThrow("NOT NULL");
    expect(await store.listMessages(A, 10)).toEqual([]);
    expect(await boundsOf(store)).toEqual([undefined, undefined, 3, false]);
    expect(listener).not.toHaveBeenCalled();

    // Transaksinya sudah ditutup, jadi perubahan berikutnya tetap bisa.
    await store.saveNewer(A, page([1, 2, 3]));
    expect(await boundsOf(store)).toEqual([1, 3, 3, false]);
  });

  test("pesan ikut batal kalau percakapannya gagal disimpan", async () => {
    const db = open();
    const store = createSqliteStore(db, USER);
    await store.saveConversations([conversation()]);
    db.execSync(`CREATE TRIGGER gagal BEFORE INSERT ON conversations
      BEGIN SELECT RAISE(ABORT, 'disk penuh'); END`);
    await expect(store.receive(message(1))).rejects.toThrow("disk penuh");
    expect(await store.listMessages(A, 10)).toEqual([]);
  });

  test("profil tidak tersimpan sebagian", async () => {
    const db = open();
    const store = createSqliteStore(db, USER);
    const budi = { id: "budi", phone: "+62812", name: null, about: null, avatarKey: "lama" };
    const members = [{ ...budi, role: "member" as const, deliveredSeq: 0, readSeq: 0 }];
    await store.saveConversations([A, B].map((id) => ({ ...conversation(id), members })));
    db.execSync(`CREATE TRIGGER gagal BEFORE INSERT ON conversations WHEN NEW.id = '${B}'
      BEGIN SELECT RAISE(ABORT, 'disk penuh'); END`);
    await expect(store.saveUser({ ...budi, avatarKey: "baru" })).rejects.toThrow("disk penuh");
    expect((await store.getConversation(A))?.members).toEqual(members);
  });

  test("daftar percakapan tidak tersimpan sebagian", async () => {
    const db = open();
    const store = createSqliteStore(db, USER);
    db.execSync(`CREATE TRIGGER gagal BEFORE INSERT ON conversations WHEN NEW.id = '${B}'
      BEGIN SELECT RAISE(ABORT, 'disk penuh'); END`);
    const both = [conversation(), conversation(B)];
    await expect(store.saveConversations(both)).rejects.toThrow("disk penuh");
    expect(await store.listChats()).toEqual([]);
  });
});

describe("indeks", () => {
  /** Rencana SQLite untuk setiap SELECT ke tabel messages yang dijalankan `task`. */
  async function plansOf(task: (store: ReturnType<typeof createSqliteStore>) => Promise<unknown>) {
    const db = open();
    const queries: [string, (string | number | null)[]][] = [];
    const store = createSqliteStore(
      {
        ...db,
        getAllSync<Row>(source: string, params: (string | number | null)[]) {
          queries.push([source, params]);
          return db.getAllSync<Row>(source, params);
        },
      },
      USER,
    );
    await store.saveConversations([conversation()]);
    queries.length = 0;
    await task(store);
    return queries
      .filter(([source]) => source.includes("FROM messages"))
      .map(([source, params]) => ({
        source,
        plan: db
          .getAllSync<{ detail: string }>(`EXPLAIN QUERY PLAN ${source}`, params)
          .map((row) => row.detail)
          .join("\n"),
      }));
  }

  test.each([
    ["listMessages", "seq >= ?", (store) => store.listMessages(A, 10)],
    ["pesan terakhir di listChats", "ORDER BY seq DESC", (store) => store.listChats()],
  ] satisfies [string, string, Parameters<typeof plansOf>[0]][])(
    "%s memakai messages_by_seq",
    async (_name, part, task) => {
      const found = (await plansOf(task)).filter(({ source }) => source.includes(part));
      expect(found).toHaveLength(1);
      expect(found[0]?.plan).toContain("INDEX messages_by_seq (conversationId=?");
      expect(found[0]?.plan).not.toContain("SCAN messages");
    },
  );
});

test("catatan person: memberi tahu tampilan, kunci lain tidak", async () => {
  const store = createSqliteStore(open(), USER);
  const listener = vi.fn();
  store.subscribe(listener);
  await store.keys.write({ device: "d", "session:x": "s" });
  expect(listener).not.toHaveBeenCalled();
  await store.keys.write({ "person:budi": "{}" });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(await store.keys.read("person:budi")).toBe("{}");
});
