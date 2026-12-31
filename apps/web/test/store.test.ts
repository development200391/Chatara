import "fake-indexeddb/auto";
import type { LocalStore } from "@chatara/client-core";
import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  A,
  B,
  boundsOf,
  conversation,
  message,
  pending,
  testKeys,
  testStore,
  USER,
} from "../../../packages/client-core/test/storeContract.ts";
import { countUnsent, deleteStores, openStore } from "../src/store.ts";

const opened: LocalStore[] = [];
function open(userId = USER) {
  const store = openStore(userId);
  opened.push(store);
  return store;
}

let store: LocalStore;
beforeEach(() => {
  store = open();
});
afterEach(async () => {
  for (const each of opened.splice(0)) each.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
});

testStore(() => open());
testKeys(() => open().keys);

test("kunci tetap ada setelah ditutup dan dibuka lagi", async () => {
  const first = open();
  await first.keys.write({ account: "a" });
  first.close();
  expect(await open().keys.read("account")).toBe("a");
});

test("database versi 3 naik ke versi 4 tanpa kehilangan chat", async () => {
  const old = new Dexie("chatara-lama");
  old.version(1).stores({ conversations: "id", messages: "id, [conversationId+seq], status" });
  old.version(2).stores({ files: "id" });
  old.version(3).stores({ messages: "id, [conversationId+seq], status, targetId" });
  const known = { ...conversation(A, 1), syncedSeq: 1, firstSeq: 1, hasOlder: false };
  const first = { ...message(1), status: "sent" as const };
  await old.table("conversations").put(known);
  await old.table("messages").put(first);
  old.close();

  const next = open("lama");
  expect(await next.listMessages(A, 10)).toEqual([first]);
  await next.keys.write({ account: "a" });
  expect(await next.keys.read("account")).toBe("a");
});

test("database versi 4 naik ke versi 5: pesan terkunci ditemukan", async () => {
  const old = new Dexie("chatara-lama");
  old.version(1).stores({ conversations: "id", messages: "id, [conversationId+seq], status" });
  old.version(2).stores({ files: "id" });
  old.version(3).stores({ messages: "id, [conversationId+seq], status, targetId" });
  old.version(4).stores({ keys: "name" });
  const known = { ...conversation(A, 2), syncedSeq: 2, firstSeq: 1, hasOlder: false };
  const first = { ...message(1), status: "sent" as const };
  const sealed = { ...message(2), enc: 1, status: "sent" as const };
  await old.table("conversations").put(known);
  await old.table("messages").bulkPut([first, sealed]);
  await old.table("keys").put({ name: "account", value: "a" });
  old.close();

  const next = open("lama");
  expect(await next.listMessages(A, 10)).toEqual([first, sealed]);
  expect(await next.listLocked()).toEqual([sealed]);
  expect(await next.keys.read("account")).toBe("a");
});

const bounds = () => boundsOf(store);

test("database versi 2 yang pesannya tanpa targetId tetap terbaca", async () => {
  const old = new Dexie("chatara-lama");
  old.version(1).stores({ conversations: "id", messages: "id, [conversationId+seq], status" });
  old.version(2).stores({ files: "id" });
  const known = { ...conversation(A, 1), syncedSeq: 1, firstSeq: 1, hasOlder: false };
  const { targetId: _, ...first } = { ...message(1), status: "sent" as const };
  const { targetId: __, ...waiting } = pending("p1");
  await old.table("conversations").put(known);
  await old.table("messages").bulkPut([first, waiting]);
  old.close();

  const next = open("lama");
  expect(await next.listMessages(A, 10)).toEqual([first, waiting]);
  expect((await next.listChats())[0]?.last).toEqual(waiting);
  expect(await next.findMessages([first.id])).toEqual([first]);
  await next.receive({ ...message(2), kind: "edit", targetId: first.id, payload: "baru" });
  expect((await next.listMessages(A, 10)).map((each) => each.payload)).toEqual(["baru", "p1"]);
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

  test("profil berubah bersamaan dengan pesan masuk: keduanya tersimpan", async () => {
    const other = open();
    const budi = { id: "budi", phone: "+62812", name: null, about: null, avatarKey: null };
    await store.saveConversations([
      { ...conversation(), members: [{ ...budi, role: "member", deliveredSeq: 0, readSeq: 0 }] },
    ]);
    await Promise.all([
      store.receive(message(1)),
      other.saveUser({ ...budi, avatarKey: "foto" }),
      store.receive(message(2)),
    ]);
    expect((await store.getConversation(A))?.members[0]?.avatarKey).toBe("foto");
    expect(await bounds()).toEqual([1, 2, 2, false]);
  });

  test("pengguna lain tidak melihat data", async () => {
    await store.saveConversations([conversation()]);
    await store.receive(message(1));
    await store.addPending(pending("p1"));
    const other = open("budi");
    expect(await other.getConversation(A)).toBeUndefined();
    expect(await other.listChats()).toEqual([]);
    expect(await other.listMessages(A, 10)).toEqual([]);
    expect(await other.listOutbox()).toEqual([]);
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
    expect(await open().listOutbox()).toEqual([]);
  });
});

describe("file di browser", () => {
  const filesOf = (userId = USER) => {
    const found = openStore(userId);
    opened.push(found);
    return found.files;
  };

  test("disimpan, dibaca, ditimpa, dan dihapus", async () => {
    const files = filesOf();
    expect(await files.get("f1")).toBeUndefined();
    await files.save("f1", new Blob(["satu"]));
    await files.save("f1", new Blob(["dua"]));
    await files.save("f2", new Blob(["tetap"]));
    expect(await (await files.get("f1"))?.text()).toBe("dua");
    await files.remove("f1");
    expect(await files.get("f1")).toBeUndefined();
    expect(await (await files.get("f2"))?.text()).toBe("tetap");
  });

  test("pengguna lain tidak melihat filenya, dan hilang saat keluar", async () => {
    await filesOf().save("f1", new Blob(["rahasia"]));
    expect(await filesOf("budi").get("f1")).toBeUndefined();
    await deleteStores();
    expect(await filesOf().get("f1")).toBeUndefined();
  });

  test("data versi 1 tetap ada setelah naik ke versi 2", async () => {
    // Susunan sebelum ada tabel `files`.
    const old = new Dexie("chatara-lama");
    old.version(1).stores({
      conversations: "id",
      messages: "id, [conversationId+seq], status",
    });
    await old.table("conversations").put({ ...conversation(A, 1), firstSeq: 1, syncedSeq: 1 });
    await old.table("messages").bulkPut([{ ...message(1), status: "sent" }, pending("p1")]);
    old.close();

    const upgraded = openStore("lama");
    opened.push(upgraded);
    const list = await upgraded.listMessages(A, 10);
    expect(list.map((each) => each.id)).toEqual([message(1).id, "p1"]);
    expect((await upgraded.listOutbox()).map((each) => each.id)).toEqual(["p1"]);
    await upgraded.files.save("f1", new Blob(["baru"]));
    expect(await (await upgraded.files.get("f1"))?.text()).toBe("baru");
  });
});
