import "fake-indexeddb/auto";
import type { LocalMessage } from "@chatara/client-core";
import type { Conversation, Message } from "@chatara/shared";
import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { countUnsent, deleteStores, openStore, type WebStore } from "../src/store.ts";

const USER = "ani";
const A = "percakapan-a";
const B = "percakapan-b";

const opened: WebStore[] = [];
function open(userId = USER) {
  const store = openStore(userId);
  opened.push(store);
  return store;
}

let store: WebStore;
beforeEach(() => {
  store = open();
});
afterEach(async () => {
  for (const each of opened.splice(0)) each.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
});

const conversation = (id = A, lastSeq = 0): Conversation => ({
  id,
  type: "direct",
  title: null,
  avatarKey: null,
  lastSeq,
  members: [],
});

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

const message = (seq: number, conversationId = A): Message => ({
  id: `${conversationId}-${String(seq).padStart(4, "0")}`,
  conversationId,
  seq,
  senderId: "budi",
  kind: "text",
  enc: 0,
  payload: `pesan ${seq}`,
  createdAt: at(seq),
});

const pending = (id: string, minute = 100, conversationId = A): LocalMessage => ({
  id,
  conversationId,
  senderId: USER,
  kind: "text",
  enc: 0,
  payload: id,
  createdAt: at(minute),
  status: "pending",
});

const page = (seqs: number[], hasMore = false, conversationId = A) => ({
  messages: seqs.map((seq) => message(seq, conversationId)),
  hasMore,
});

const seqs = async (from = store, conversationId = A, limit = 100) =>
  (await from.listMessages(conversationId, limit)).map((each) => each.seq);

const bounds = async () => {
  const known = await store.getConversation(A);
  return [known?.firstSeq, known?.syncedSeq, known?.lastSeq, known?.hasOlder];
};

describe("saveConversations", () => {
  test("percakapan baru tanpa pesan langsung sinkron", async () => {
    await store.saveConversations([conversation()]);
    expect(await bounds()).toEqual([undefined, 0, 0, false]);
  });

  test("percakapan baru berisi pesan belum sinkron", async () => {
    await store.saveConversations([conversation(A, 5)]);
    expect(await bounds()).toEqual([undefined, undefined, 5, false]);
  });

  test("simpan ulang tidak mengubah batas, lastSeq tidak turun", async () => {
    await store.saveConversations([conversation(A, 6)]);
    await store.saveNewer(A, page([4, 5, 6], true));
    await store.saveConversations([{ ...conversation(A, 9), title: "Baru" }]);
    expect(await bounds()).toEqual([4, 6, 9, true]);
    expect((await store.getConversation(A))?.title).toBe("Baru");
    await store.saveConversations([conversation(A, 0)]);
    expect(await bounds()).toEqual([4, 6, 9, true]);
  });

  test("data lama ber-lastSeq 0 tidak menandai percakapan yang belum sinkron", async () => {
    await store.saveConversations([conversation(A, 5)]);
    await store.saveConversations([conversation(A, 0)]);
    expect(await bounds()).toEqual([undefined, undefined, 5, false]);
  });
});

describe("receive", () => {
  test("pesan berurutan tersimpan", async () => {
    await store.saveConversations([conversation()]);
    expect(await store.receive(message(1))).toBe(true);
    expect(await store.receive(message(2))).toBe(true);
    expect(await seqs()).toEqual([1, 2]);
    expect(await bounds()).toEqual([1, 2, 2, false]);
  });

  test("nomor melompat ditolak", async () => {
    await store.saveConversations([conversation()]);
    expect(await store.receive(message(2))).toBe(false);
    expect(await seqs()).toEqual([]);
    expect(await bounds()).toEqual([undefined, 0, 0, false]);
  });

  test("percakapan tidak dikenal atau belum sinkron ditolak", async () => {
    expect(await store.receive(message(1))).toBe(false);
    expect(await store.getConversation(A)).toBeUndefined();
    expect(await seqs()).toEqual([]);
    await store.saveConversations([conversation(A, 3)]);
    expect(await store.receive(message(4))).toBe(false);
    expect(await seqs()).toEqual([]);
  });

  test("pesan yang sama dua kali tetap satu", async () => {
    await store.saveConversations([conversation()]);
    await store.receive(message(1));
    expect(await store.receive(message(1))).toBe(true);
    expect(await seqs()).toEqual([1]);
    expect(await bounds()).toEqual([1, 1, 1, false]);
  });

  test("pesan sendiri yang pending menjadi sent tanpa dobel", async () => {
    await store.saveConversations([conversation()]);
    const sent = message(1);
    await store.addPending(pending(sent.id));
    await store.receive(sent);
    expect(await store.listMessages(A, 100)).toEqual([{ ...sent, status: "sent" }]);
    expect(await store.listPending()).toEqual([]);
  });
});

describe("saveNewer", () => {
  test.each([true, false])("halaman pertama: hasOlder mengikuti hasMore=%s", async (hasMore) => {
    await store.saveConversations([conversation(A, 6)]);
    await store.saveNewer(A, page([4, 5, 6], hasMore));
    expect(await bounds()).toEqual([4, 6, 6, hasMore]);
    expect(await seqs()).toEqual([4, 5, 6]);
  });

  test("halaman lanjutan menyambung dan tidak mengubah hasOlder", async () => {
    await store.saveConversations([conversation(A, 6)]);
    await store.saveNewer(A, page([4, 5], true));
    await store.saveNewer(A, page([5, 6, 7], false));
    expect(await bounds()).toEqual([4, 7, 7, true]);
    expect(await seqs()).toEqual([4, 5, 6, 7]);
  });

  test("halaman yang tidak menyambung ditolak utuh", async () => {
    await store.saveConversations([conversation(A, 5)]);
    await store.saveNewer(A, page([4, 5]));
    await expect(store.saveNewer(A, page([7, 8]))).rejects.toThrow("terlewat");
    expect(await seqs()).toEqual([4, 5]);
    expect(await bounds()).toEqual([4, 5, 5, false]);
  });

  test("percakapan tidak dikenal ditolak", async () => {
    await expect(store.saveNewer(A, page([1]))).rejects.toThrow();
    expect(await seqs()).toEqual([]);
  });

  test("halaman kosong", async () => {
    await store.saveConversations([conversation(A, 5)]);
    await store.saveNewer(A, page([]));
    expect(await bounds()).toEqual([undefined, 0, 5, false]);
    await store.saveNewer(A, page([]));
    expect(await bounds()).toEqual([undefined, 0, 5, false]);
  });
});

describe("saveOlder", () => {
  beforeEach(async () => {
    await store.saveConversations([conversation(A, 6)]);
    await store.saveNewer(A, page([5, 6], true));
  });

  test("firstSeq mundur sampai hasOlder false", async () => {
    await store.saveOlder(A, page([3, 4], true));
    expect(await bounds()).toEqual([3, 6, 6, true]);
    await store.saveOlder(A, page([1, 2], false));
    expect(await bounds()).toEqual([1, 6, 6, false]);
    expect(await seqs()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test("halaman yang sudah ada diabaikan", async () => {
    await store.saveOlder(A, page([3, 4], true));
    await store.saveOlder(A, page([3, 4], false));
    await store.saveOlder(A, page([5], false));
    expect(await bounds()).toEqual([3, 6, 6, true]);
    expect(await seqs()).toEqual([3, 4, 5, 6]);
  });

  test("halaman kosong mengakhiri hasOlder", async () => {
    await store.saveOlder(A, page([]));
    expect(await bounds()).toEqual([5, 6, 6, false]);
  });
});

describe("daftar pesan dan antrean", () => {
  test("urut, dibatasi limit, yang belum terkirim di bawah, per percakapan", async () => {
    await store.saveConversations([conversation(A, 12), conversation(B, 1)]);
    await store.saveNewer(A, page([9, 10, 11, 12]));
    await store.saveNewer(B, page([1], false, B));
    // Ditulis sebelum pesan terkirim, tetapi tetap tampil di bawah.
    await store.addPending(pending("p2", 2));
    await store.addPending({ ...pending("p1", 1), status: "failed" });
    await store.addPending(pending("lain", 3, B));
    const list = await store.listMessages(A, 2);
    expect(list.map((each) => each.seq ?? each.id)).toEqual([11, 12, "p1", "p2"]);
    expect((await seqs()).slice(0, 4)).toEqual([9, 10, 11, 12]);
  });

  test("listPending urut dari yang paling dulu ditulis, tanpa yang gagal", async () => {
    await store.addPending(pending("0003", 3));
    await store.addPending(pending("0001", 1, B));
    await store.addPending(pending("0002", 2));
    await store.addPending({ ...pending("0000", 0), status: "failed" });
    expect((await store.listPending()).map((each) => each.id)).toEqual(["0001", "0002", "0003"]);
  });

  test("setStatus mengubah yang belum terkirim saja", async () => {
    await store.saveConversations([conversation()]);
    await store.receive(message(1));
    await store.setStatus(message(1).id, "failed");
    await store.setStatus("tidak-ada", "failed");
    expect((await store.listMessages(A, 10)).map((each) => each.status)).toEqual(["sent"]);

    await store.addPending(pending("p1"));
    await store.setStatus("p1", "failed");
    expect(await store.listPending()).toEqual([]);
    await store.setStatus("p1", "pending");
    expect((await store.listPending()).map((each) => each.id)).toEqual(["p1"]);
  });
});

test("listChats: terbaru di atas, yang belum terkirim jadi last", async () => {
  await store.saveConversations([conversation("kosong"), conversation(A), conversation(B)]);
  await store.receive(message(1));
  await store.receive(message(2));
  await store.receive(message(1, B));
  await store.receive(message(2, B));
  await store.receive(message(3, B));
  const summary = async () =>
    (await store.listChats()).map((chat) => [chat.conversation.id, chat.last?.id]);

  expect(await summary()).toEqual([
    [B, message(3, B).id],
    [A, message(2).id],
    ["kosong", undefined],
  ]);
  await store.addPending(pending("p1"));
  expect(await summary()).toEqual([
    [A, "p1"],
    [B, message(3, B).id],
    ["kosong", undefined],
  ]);
});

test("listChats: pesan gagal yang lama tidak menahan chat di bawah", async () => {
  await store.saveConversations([conversation(A), conversation(B)]);
  await store.addPending({ ...pending("gagal", 0), status: "failed" });
  await store.receive(message(1, B));
  await store.receive(message(1));
  await store.receive(message(2));

  const chats = await store.listChats();
  expect(chats.map((chat) => [chat.conversation.id, chat.last?.id])).toEqual([
    [A, message(2).id],
    [B, message(1, B).id],
  ]);
});

test("listChats: waktu sama, yang belum terkirim dipakai", async () => {
  await store.saveConversations([conversation()]);
  await store.receive(message(1));
  await store.addPending(pending("p1", 1));
  expect((await store.listChats())[0]?.last?.id).toBe("p1");
});

describe("banyak tab dan pengguna", () => {
  test("dua tab menulis bersamaan: tidak ada yang hilang atau dobel", async () => {
    const other = open();
    await store.saveConversations([conversation()]);
    const numbers = Array.from({ length: 20 }, (_, index) => index + 1);
    // Kedua tab menerima pesan yang sama, sambil masing-masing menulis pesannya sendiri.
    await Promise.all([
      ...numbers.flatMap((seq) => [store.receive(message(seq)), other.receive(message(seq))]),
      store.addPending(pending("p1")),
      other.addPending(pending("p2")),
      other.saveConversations([conversation(A, 25)]),
    ]);
    const list = await other.listMessages(A, 100);
    expect(list.map((each) => each.seq ?? each.id)).toEqual([...numbers, "p1", "p2"]);
    expect(await bounds()).toEqual([1, 20, 25, false]);
  });

  test("pengguna lain tidak melihat data", async () => {
    await store.saveConversations([conversation()]);
    await store.receive(message(1));
    await store.addPending(pending("p1"));
    const other = open("budi");
    expect(await other.getConversation(A)).toBeUndefined();
    expect(await other.listChats()).toEqual([]);
    expect(await other.listMessages(A, 10)).toEqual([]);
    expect(await other.listPending()).toEqual([]);
  });

  test("countUnsent menghitung pending dan failed per pengguna", async () => {
    await store.addPending(pending("p1"));
    await store.addPending(pending("p2", 1, B));
    await store.addPending({ ...pending("p3"), status: "failed" });
    // Yang gagal ikut dihitung, karena sama-sama hilang saat keluar.
    expect(await countUnsent(USER)).toBe(3);
    expect(await countUnsent("budi")).toBe(0);
  });

  test("deleteStores hanya menghapus database chatara-*", async () => {
    await store.addPending(pending("p1"));
    await open("budi").addPending(pending("p2"));
    const foreign = new Dexie("aplikasi-lain");
    foreign.version(1).stores({ items: "id" });
    await foreign.table("items").put({ id: 1 });
    foreign.close();

    // Tab yang masih terbuka tidak boleh menghalangi penghapusan.
    await deleteStores();

    expect(await Dexie.getDatabaseNames()).toEqual(["aplikasi-lain"]);
    await foreign.open();
    expect(await foreign.table("items").count()).toBe(1);
    foreign.close();
    expect(await open().listPending()).toEqual([]);
  });
});
