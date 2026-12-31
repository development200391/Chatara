import type { Conversation, User } from "@chatara/shared";
import { describe, expect, test, vi } from "vitest";
import { type DirectTarget, openDirect } from "../src/direct.ts";
import { memoryStore } from "./memoryStore.ts";
import { conversation, USER } from "./storeContract.ts";

const PHONE = "+6281234567890";

const user = (id: string, phone: string): User => ({
  id,
  phone,
  name: null,
  about: null,
  avatarKey: null,
});
const member = (id: string, phone: string) => ({
  ...user(id, phone),
  role: "member" as const,
  deliveredSeq: 0,
  readSeq: 0,
});
const members = [member(USER, "+6281100000000"), member("budi", PHONE)];
const opened: Conversation = { ...conversation("baru"), members };

async function setup(...saved: Conversation[]) {
  const store = memoryStore();
  await store.saveConversations(saved);
  const api = {
    findUser: vi.fn(async (_phone: string) => user("budi", PHONE)),
    openChat: vi.fn(async (_userId: string) => opened),
  };
  const addConversation = vi.fn(async (_conversation: Conversation) => {});
  const open = (to: DirectTarget = { phone: PHONE }) =>
    openDirect({ api, client: { addConversation }, store, ownId: USER, to });
  return { api, addConversation, open, store };
}

describe("openDirect", () => {
  test("chat yang sudah ada dibuka tanpa memanggil api", async () => {
    const me = await setup({ ...conversation("lama"), members });
    await expect(me.open()).resolves.toBe("lama");
    await expect(me.open({ id: "budi" })).resolves.toBe("lama");
    expect(me.api.findUser).not.toHaveBeenCalled();
    expect(me.api.openChat).not.toHaveBeenCalled();
    expect(me.addConversation).not.toHaveBeenCalled();
  });

  const deleted = [member(USER, "+6281100000000"), { ...member("budi", PHONE), phone: null }];

  test("akunnya dihapus: chatnya tetap ditemukan lewat ID", async () => {
    const me = await setup({ ...conversation("lama"), members: deleted });
    await expect(me.open({ id: "budi" })).resolves.toBe("lama");
    expect(me.api.openChat).not.toHaveBeenCalled();
  });

  test("akunnya dihapus: lewat nomor lamanya, server ditanya lagi", async () => {
    const me = await setup({ ...conversation("lama"), members });
    await me.store.saveUser({ ...user("budi", PHONE), phone: null });
    await expect(me.open()).resolves.toBe("baru");
    expect(me.api.findUser.mock.calls).toEqual([[PHONE]]);
  });

  test("grup berisi orang itu dan chat dengan orang lain tidak dipakai", async () => {
    const other = [member(USER, "+6281100000000"), member("sari", "+6285712345678")];
    const me = await setup(
      { ...conversation("grup"), type: "group", members },
      { ...conversation("sari"), members: other },
    );
    await expect(me.open()).resolves.toBe("baru");
  });

  test("belum ada: cari nomornya, buka chat, lalu simpan", async () => {
    const me = await setup();
    await expect(me.open()).resolves.toBe("baru");
    expect(me.api.findUser.mock.calls).toEqual([[PHONE]]);
    expect(me.api.openChat.mock.calls).toEqual([["budi"]]);
    expect(me.addConversation.mock.calls).toEqual([[opened]]);
  });

  test("orangnya diketahui: tanpa findUser", async () => {
    const me = await setup();
    await expect(me.open({ id: "budi" })).resolves.toBe("baru");
    expect(me.api.findUser).not.toHaveBeenCalled();
    expect(me.api.openChat.mock.calls).toEqual([["budi"]]);
    expect(me.addConversation.mock.calls).toEqual([[opened]]);
  });

  test.each(["findUser", "openChat"] as const)(
    "%s gagal: diteruskan, tidak ada yang disimpan",
    async (name) => {
      const me = await setup();
      const error = new Error("gagal");
      me.api[name].mockRejectedValue(error);
      await expect(me.open()).rejects.toBe(error);
      expect(me.addConversation).not.toHaveBeenCalled();
    },
  );
});

test.each<[string, Conversation]>([
  [
    "chat dengan orang lain",
    { ...opened, members: [member(USER, "+6281100000000"), member("eve", PHONE)] },
  ],
  ["grup", { ...opened, type: "group" }],
])("openDirect: server memberi %s: ditolak dan tidak disimpan", async (_name, wrong) => {
  const me = await setup();
  me.api.openChat.mockResolvedValue(wrong);
  await expect(me.open()).rejects.toThrow("orang lain");
  expect(me.addConversation).not.toHaveBeenCalled();
});
