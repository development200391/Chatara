import type { Member } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import { memberOf, progressOf, withReceipt } from "../src/receipts.ts";
import { addReceipt, countsAsUnread, mergeConversation, readSeqOf } from "../src/rules.ts";
import type { LocalConversation, LocalMessage } from "../src/store.ts";
import { conversation, message, pending, USER } from "./storeContract.ts";

const member = (
  id: string,
  deliveredSeq = 0,
  readSeq = 0,
  role: Member["role"] = "member",
): Member => ({
  id,
  phone: "+6281234567890",
  name: id,
  about: null,
  avatarKey: null,
  role,
  deliveredSeq,
  readSeq,
});
const chat = (...members: Member[]): LocalConversation => ({
  ...conversation(undefined, 9),
  members,
  hasOlder: false,
});
const own: LocalMessage = { ...message(5), senderId: USER, status: "sent" };

describe("progressOf", () => {
  test.each([
    [0, 0, "sent"],
    [4, 4, "sent"],
    [5, 4, "delivered"],
    [5, 5, "read"],
  ])("1-on-1: sampai %i, dibaca %i = %s", (delivered, read, progress) => {
    const direct = chat(member(USER), member("budi", delivered, read));
    expect(progressOf(own, direct, USER)).toBe(progress);
  });

  test("grup: menunggu semua anggota lain", () => {
    const of = (...others: Member[]) => progressOf(own, chat(member(USER), ...others), USER);
    expect(of(member("budi", 5, 5), member("sari"))).toBe("sent");
    expect(of(member("budi", 5, 5), member("sari", 5))).toBe("delivered");
    expect(of(member("budi", 5, 5), member("sari", 5, 5))).toBe("read");
  });

  test("yang sudah keluar tidak ditunggu; tanpa anggota lain tetap sent", () => {
    const left = member("sari", 0, 0, "left");
    expect(progressOf(own, chat(member(USER), member("budi", 5, 5), left), USER)).toBe("read");
    expect(progressOf(own, chat(member(USER), left), USER)).toBe("sent");
    expect(progressOf(own, chat(member(USER)), USER)).toBe("sent");
  });

  test.each(["pending", "uploading", "failed"] as const)("%s diteruskan", (status) => {
    const direct = chat(member(USER), member("budi", 9, 9));
    expect(progressOf({ ...pending("p1"), status }, direct, USER)).toBe(status);
  });
});

test("withReceipt: nomor tidak turun, read ikut menaikkan delivered", () => {
  const known = member("budi", 5, 3);
  expect(withReceipt(known, { type: "delivered", seq: 2 })).toEqual(known);
  expect(withReceipt(known, { type: "read", seq: 2 })).toEqual(known);
  expect(withReceipt(known, { type: "delivered", seq: 8 })).toEqual(member("budi", 8, 3));
  expect(withReceipt(known, { type: "read", seq: 8 })).toEqual(member("budi", 8, 8));
});

test("addReceipt: undefined kalau tidak berubah atau tidak dikenal", () => {
  const known = chat(member(USER), member("budi", 5, 3));
  const receipt = { conversationId: known.id, userId: "budi", type: "read" as const, seq: 3 };
  expect(addReceipt(known, receipt)).toBeUndefined();
  expect(addReceipt(known, { ...receipt, userId: "dodi", seq: 9 })).toBeUndefined();
  expect(addReceipt(undefined, receipt)).toBeUndefined();
  const next = addReceipt(known, { ...receipt, seq: 4 });
  expect(next?.members).toEqual([member(USER), member("budi", 5, 4)]);
  expect(memberOf(known, "budi")).toEqual(member("budi", 5, 3));
});

test("mergeConversation mengambil nomor terbesar dari dua sisi", () => {
  const known = chat(member(USER, 2, 2), member("budi", 7, 1));
  const server = { ...conversation(), members: [member(USER, 6, 4), member("budi", 3, 3)] };
  expect(mergeConversation(known, server).members).toEqual([
    member(USER, 6, 4),
    member("budi", 7, 3),
  ]);
});

test("readSeqOf: nomor sendiri, atau lastSeq kalau bukan anggota", () => {
  expect(readSeqOf(chat(member(USER, 6, 4)), USER)).toBe(4);
  expect(readSeqOf(chat(member("budi")), USER)).toBe(9);
});

test("countsAsUnread: pesan sendiri dan system tidak dihitung", () => {
  const other: LocalMessage = { ...message(1), status: "sent" };
  expect(countsAsUnread(other, USER)).toBe(true);
  expect(countsAsUnread(own, USER)).toBe(false);
  expect(countsAsUnread({ ...other, kind: "system" }, USER)).toBe(false);
});
