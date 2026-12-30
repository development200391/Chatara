import { beforeEach, describe, expect, test } from "vitest";
import { readRoom } from "../src/room.ts";
import { memoryStore } from "./memoryStore.ts";
import { A, conversation, page, pending } from "./storeContract.ts";

let store: ReturnType<typeof memoryStore>;
beforeEach(async () => {
  store = memoryStore();
  await store.saveConversations([conversation(A, 3)]);
  await store.saveNewer(A, page([1, 2, 3]));
});

const read = async (limit: number) => {
  const room = await readRoom(store, A, limit);
  return { ...room, messages: room.messages.map((each) => each.seq ?? each.id) };
};

describe("readRoom", () => {
  test("tepat limit: tidak ada yang lebih lama", async () => {
    expect(await read(3)).toMatchObject({ limit: 3, hasMoreHere: false, messages: [1, 2, 3] });
  });

  test("limit+1: yang tertua dibuang", async () => {
    expect(await read(2)).toMatchObject({ hasMoreHere: true, messages: [2, 3] });
  });

  test("yang belum terkirim tidak ikut dihitung", async () => {
    await store.addPending(pending("p1"));
    await store.addPending({ ...pending("p2"), status: "failed" });
    expect(await read(3)).toMatchObject({ hasMoreHere: false, messages: [1, 2, 3, "p1", "p2"] });
    expect(await read(2)).toMatchObject({ hasMoreHere: true, messages: [2, 3, "p1", "p2"] });
  });

  test("percakapan tidak dikenal", async () => {
    expect(await readRoom(store, "lain", 10)).toEqual({
      limit: 10,
      conversation: undefined,
      messages: [],
      hasMoreHere: false,
    });
  });
});
