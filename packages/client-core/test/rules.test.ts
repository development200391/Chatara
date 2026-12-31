import type { Conversation, Member } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import {
  acceptMembers,
  erasedBy,
  isFromMember,
  isPlausible,
  mergeConversation,
  mergeMessage,
  unannouncedIn,
  withChanges,
} from "../src/rules.ts";
import type { LocalConversation, LocalMessage } from "../src/store.ts";
import { conversation, message, pending, USER } from "./storeContract.ts";

const member = (id: string, role: Member["role"] = "member"): Member => ({
  id,
  phone: "+6281200000001",
  name: id,
  about: null,
  avatarKey: null,
  role,
  deliveredSeq: 0,
  readSeq: 0,
});
const chat = (type: Conversation["type"], ...ids: string[]): Conversation => ({
  ...conversation(),
  type,
  members: ids.map((id) => member(id)),
});
const idsOf = ({ members }: LocalConversation) => members.map(({ id }) => id);

describe("isPlausible", () => {
  test("chat berdua dengan diri sendiri dan satu orang lain", () => {
    expect(isPlausible(chat("direct", USER, "budi"), USER)).toBe(true);
  });

  test.each([
    ["tiga orang", [USER, "budi", "eve"]],
    ["dua orang tanpa diri sendiri", ["budi", "eve"]],
    ["orang yang sama dua kali", [USER, USER]],
    ["diri sendiri, lalu lawan dua kali", [USER, "budi", "budi"]],
    ["sendirian", [USER]],
  ])("chat berdua berisi %s: ditolak", (_name, ids) => {
    expect(isPlausible(chat("direct", ...ids), USER)).toBe(false);
  });

  test("grup boleh berapa pun", () => {
    expect(isPlausible(chat("group", USER, "budi", "eve"), USER)).toBe(true);
  });
});

describe("mergeConversation chat berdua", () => {
  const known = mergeConversation(undefined, chat("direct", USER, "budi"));

  test.each<[string, Conversation]>([
    ["diganti", chat("direct", USER, "eve")],
    ["ditambah", chat("direct", USER, "budi", "eve")],
    ["dijadikan grup", chat("group", USER, "budi", "eve")],
  ])("lawan bicara tidak bisa %s", (_name, next) => {
    const merged = mergeConversation(known, next);
    expect(idsOf(merged)).toEqual([USER, "budi"]);
    expect(merged.type).toBe("direct");
  });

  test("grup tidak bisa dijadikan chat berdua", () => {
    const group = mergeConversation(undefined, chat("group", USER, "budi"));
    expect(mergeConversation(group, chat("direct", USER, "budi")).type).toBe("group");
  });

  test("profil lawan tetap diperbarui", () => {
    const next = chat("direct", USER, "budi");
    next.members[1] = { ...member("budi"), name: "Budi Baru", readSeq: 3 };
    expect(mergeConversation(known, next).members[1]).toMatchObject({
      name: "Budi Baru",
      readSeq: 3,
    });
  });
});

describe("isFromMember", () => {
  const group: LocalConversation = {
    ...chat("group", USER, "budi"),
    hasOlder: false,
    announcedIds: [USER],
    leftSeqs: { budi: 5 },
  };
  const from = (senderId: string, seq?: number, known = group, conversationId = known.id) =>
    isFromMember(known, { senderId, conversationId, ...(seq !== undefined && { seq }) });

  test("yang diakui diterima, yang lain atau percakapan lain tidak", () => {
    expect(from(USER, 9)).toBe(true);
    expect(from("eve", 1)).toBe(false);
    expect(from(USER, 9, group, "lain")).toBe(false);
  });

  test("yang sudah keluar hanya sampai saat keluarnya, walau ada di daftar", () => {
    expect(from("budi", 4)).toBe(true);
    expect(from("budi", 5)).toBe(true);
    expect(from("budi", 6)).toBe(false);
    expect(from("budi")).toBe(false);
  });

  test("setelah disetujui: diterima lagi, yang lain tidak ikut", () => {
    const back = acceptMembers(group, ["budi"]);
    expect(from("budi", 8, back)).toBe(true);
    expect(back.announcedIds).toEqual([USER, "budi"]);
    expect(from("eve", 8, back)).toBe(false);
  });

  test("muncul lalu hilang tanpa catatan: tetap ditolak, sebesar apa pun lastSeq", () => {
    let known = mergeConversation(undefined, chat("group", USER));
    for (const next of [chat("group", USER, "eve"), chat("group", USER)]) {
      known = mergeConversation(known, { ...next, lastSeq: 1_000_000 });
      expect(from("eve", 1, known)).toBe(false);
    }
  });

  test("chat berdua cukup ada di daftar", () => {
    const direct = { ...mergeConversation(undefined, chat("direct", USER, "budi")) };
    expect(from("budi", 9, { ...direct, announcedIds: [] })).toBe(true);
    expect(from("eve", 1, direct)).toBe(false);
  });
});

test("chat berdua tidak pernah punya anggota yang belum diberitahukan", () => {
  const known = mergeConversation(undefined, chat("direct", USER, "budi"));
  expect(unannouncedIn({ ...known, announcedIds: [] })).toEqual([]);
});

describe("mergeMessage", () => {
  const known = pending("p1");
  const sent = { ...message(1), id: "p1", senderId: USER, status: "sent" as const };

  test("belum ada: disimpan apa adanya", () => {
    expect(mergeMessage(undefined, sent)).toBe(sent);
  });

  test("pesan sendiri menerima nomor dan waktu saja", () => {
    expect(mergeMessage(known, sent)).toEqual({
      ...known,
      seq: 1,
      createdAt: sent.createdAt,
      status: "sent",
    });
  });

  test("yang sudah terkirim, atau dari orang lain, tidak berubah", () => {
    expect(mergeMessage(sent, { ...sent, payload: "" })).toBeUndefined();
    expect(mergeMessage(known, { ...sent, senderId: "budi" })).toBeUndefined();
    expect(mergeMessage(known, { ...sent, conversationId: "lain" })).toBeUndefined();
  });
});

test("delete dan edit dari pengirim yang sama tidak mengubah catatan system", () => {
  const system: LocalMessage = { ...message(1), kind: "system", status: "sent" };
  const change = (seq: number, kind: "edit" | "delete"): LocalMessage => ({
    ...message(seq),
    status: "sent",
    senderId: system.senderId,
    kind,
    targetId: system.id,
    payload: kind === "edit" ? "palsu" : "",
  });
  const changes = [change(2, "edit"), change(3, "delete")];

  expect(erasedBy(changes)(system)).toBe(false);
  expect(withChanges([system], changes)).toEqual([system]);
});
