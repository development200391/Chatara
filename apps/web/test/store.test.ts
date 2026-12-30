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

const bounds = () => boundsOf(store);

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
