import { beforeEach, describe, expect, test } from "vitest";
import { readRoom } from "../src/room.ts";
import { rememberPerson } from "../src/trust.ts";
import { memoryStore } from "./memoryStore.ts";
import { A, conversation, message, page, pending } from "./storeContract.ts";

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

  test("targets: pesan yang dibalas, juga di luar limit; yang tidak ada dilewati", async () => {
    const reply = (id: string, targetId: string) => ({ ...pending(id), targetId });
    await store.addPending(reply("p1", message(1).id));
    await store.addPending(reply("p2", "tidak-ada"));
    const room = await read(1);
    expect(room.messages).toEqual([3, "p1", "p2"]);
    expect([...room.targets.keys()]).toEqual([message(1).id]);
    expect(room.targets.get(message(1).id)?.seq).toBe(1);
  });

  test("changedIds: hanya anggota yang masih di dalam", async () => {
    const member = (id: string, role: "member" | "left") => ({
      id,
      phone: "+62812",
      name: id,
      about: null,
      avatarKey: null,
      deliveredSeq: 0,
      readSeq: 0,
      role,
    });
    const members = [member("budi", "member"), member("cici", "left"), member("dodi", "member")];
    await store.saveConversations([{ ...conversation(A, 3), members }]);
    for (const userId of ["budi", "cici", "dodi"]) {
      await rememberPerson(store.keys, { userId, accountKey: "lama" });
    }
    expect((await read(3)).changedIds).toEqual([]);
    for (const userId of ["budi", "cici"]) {
      await rememberPerson(store.keys, { userId, accountKey: "baru" });
    }
    expect((await read(3)).changedIds).toEqual(["budi"]);
  });

  test("percakapan tidak dikenal", async () => {
    expect(await readRoom(store, "lain", 10)).toEqual({
      limit: 10,
      conversation: undefined,
      changedIds: [],
      messages: [],
      targets: new Map(),
      hasMoreHere: false,
    });
  });
});
