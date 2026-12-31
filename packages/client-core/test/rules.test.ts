import type { Conversation, Member } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import {
  acceptMembers,
  addNewerPage,
  erasedBy,
  isFromMember,
  isHeld,
  isOutdated,
  isPlausible,
  mergeConversation,
  mergeMessage,
  receiveMessage,
  recipientsOf,
  startGroup,
  unannouncedIn,
  withChanges,
} from "../src/rules.ts";
import type { LocalConversation, LocalMessage } from "../src/store.ts";
import { conversation, message, pending, USER } from "./storeContract.ts";
import { uid } from "./uid.ts";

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

describe("keanggotaan grup", () => {
  const [ANI, BUDI, EVE] = [uid("ani"), uid("budi"), uid("eve")];
  const server = (lastSeq: number, ...ids: string[]) => ({ ...chat("group", ...ids), lastSeq });
  const begin = (...ids: string[]) => mergeConversation(undefined, server(0, ...ids));
  const written = (known: LocalConversation, seq: number, senderId: string, event?: object) => {
    const next = receiveMessage(known, {
      ...message(seq),
      id: uid(`pesan-${seq}`),
      conversationId: known.id,
      senderId,
      ...(event && { kind: "system" as const, payload: JSON.stringify(event) }),
    });
    if (!next) throw new Error("Nomornya melompat");
    return next.conversation;
  };
  /** Melompati nomor yang tidak penting untuk tesnya. */
  const at = (known: LocalConversation, seq: number) => ({ ...known, syncedSeq: seq - 1 });
  const from = (known: LocalConversation, senderId: string, seq: number) =>
    isFromMember(known, { conversationId: known.id, senderId, seq });

  test.each([
    ["left", EVE, { type: "left" }],
    ["removed", ANI, { type: "removed", userId: EVE }],
  ])("catatan %s untuk yang tidak diakui tidak mengesahkan", (_name, writer, event) => {
    const known = written(begin(ANI), 1, writer, event);
    expect(known.leftSeqs).toEqual({});
    expect(from(known, EVE, 1)).toBe(false);
  });

  test.each([
    ["hilang dari daftar", server(6, ANI)],
    ["role left", { ...server(6, ANI), members: [member(ANI), member(BUDI, "left")] }],
  ])("diakui lalu %s: hanya pesan sampai saat itu", (_name, next) => {
    const known = mergeConversation(begin(ANI, BUDI), next);
    expect(recipientsOf(known)).toEqual([ANI]);
    expect(from(known, BUDI, 6)).toBe(true);
    expect(from(known, BUDI, 7)).toBe(false);

    const exact = written(at(known, 4), 4, BUDI, { type: "left" });
    expect(exact.leftSeqs).toEqual({ [BUDI]: 4 });
    expect(from(exact, BUDI, 5)).toBe(false);
  });

  test("muncul lagi tanpa catatan: asing dan menahan; dengan catatan diakui", () => {
    const gone = mergeConversation(begin(ANI, BUDI), server(0, ANI));
    const back = mergeConversation(gone, server(0, ANI, BUDI));
    expect(unannouncedIn(back)).toEqual([BUDI]);
    expect(isHeld(back)).toBe(true);
    expect(recipientsOf(back)).toEqual([ANI]);

    const noted = written(back, 1, ANI, { type: "added", userIds: [BUDI] });
    expect(unannouncedIn(noted)).toEqual([]);
    expect(isHeld(noted)).toBe(false);
    expect(from(noted, BUDI, 9)).toBe(true);
  });

  test("menulis setelah keluar lalu keluar lagi: diberitahukan", () => {
    const left = written(at(begin(ANI, BUDI), 4), 4, BUDI, { type: "left" });
    expect(left.leftSeqs).toEqual({ [BUDI]: 4 });
    expect(written(left, 5, ANI).leftSeqs).toEqual({ [BUDI]: 4 });
    const old = { ...left, syncedSeq: 2 };
    expect(written(old, 3, BUDI).leftSeqs).toEqual({ [BUDI]: 4 });

    const wrote = written(at(left, 13), 13, BUDI);
    const again = written(at(wrote, 15), 15, BUDI, { type: "left" });
    expect(unannouncedIn(again)).toEqual([BUDI]);
    expect(from(again, BUDI, 13)).toBe(false);
    expect(from(acceptMembers(again, [BUDI]), BUDI, 13)).toBe(true);
  });

  test("orang asing yang sudah pergi: diberitahukan tanpa menahan", () => {
    const came = mergeConversation(begin(ANI), server(0, ANI, EVE));
    const gone = { ...mergeConversation(came, server(0, ANI)), syncedSeq: 7 };
    expect(unannouncedIn(gone)).toEqual([EVE]);
    expect(isHeld(gone)).toBe(false);

    const accepted = acceptMembers(gone, [EVE]);
    expect(accepted.leftSeqs).toEqual({ [EVE]: 7 });
    expect(unannouncedIn(accepted)).toEqual([]);
    expect(from(accepted, EVE, 7)).toBe(true);
    expect(from(accepted, EVE, 8)).toBe(false);
  });

  test("startGroup: hanya pilihan sendiri, dan hanya draf yang bisa diganti", () => {
    const draft = startGroup(undefined, server(0, ANI, BUDI));
    expect(draft.announcedIds).toEqual([ANI, BUDI]);
    expect(startGroup(draft, server(0, ANI, EVE)).announcedIds).toEqual([ANI, EVE]);

    const made = mergeConversation(draft, server(1, ANI, BUDI, EVE));
    expect(unannouncedIn(made)).toEqual([EVE]);
    expect(isHeld(made)).toBe(true);
    expect(startGroup(made, server(0, ANI, EVE))).toBe(made);
  });

  test("dipilih tetapi tidak dimasukkan server: bukan orang asing, tidak diberi kunci", () => {
    const made = mergeConversation(begin(ANI, BUDI, EVE), server(1, ANI, BUDI));
    expect(unannouncedIn(made)).toEqual([]);
    expect(recipientsOf(made)).toEqual([ANI, BUDI]);
    expect(isHeld(made)).toBe(false);
  });

  test("catatan keluar datang setelah batasnya dipotong halaman lama: tidak diperingatkan", () => {
    const gone = mergeConversation(begin(ANI, BUDI), server(6, ANI));
    const page = (seqs: number[]) => ({
      messages: seqs.map((seq) => ({ ...message(seq), conversationId: gone.id, senderId: ANI })),
      hasMore: false,
    });
    const capped = addNewerPage(gone, page([1, 2])).conversation;
    expect(capped.leftSeqs).toEqual({ [BUDI]: 2 });

    const wrote = written(capped, 3, BUDI);
    expect(unannouncedIn(wrote)).toEqual([]);
    expect(from(wrote, BUDI, 3)).toBe(false);
    const noted = written(wrote, 4, BUDI, { type: "left" });
    expect(unannouncedIn(noted)).toEqual([]);
    expect(from(noted, BUDI, 3)).toBe(true);
    expect(from(noted, BUDI, 5)).toBe(false);
  });

  test("data yang lebih lama dari yang tersinkron diabaikan", () => {
    const known = { ...begin(ANI), syncedSeq: 5, lastSeq: 5 };
    expect(isOutdated(known, server(4, ANI, EVE))).toBe(true);
    expect(isOutdated(known, server(5, ANI))).toBe(false);
    expect(isOutdated(undefined, server(0))).toBe(false);
    expect(mergeConversation(known, server(4, ANI, EVE))).toBe(known);
  });

  test.each([
    [false, 3],
    [true, 100],
  ])("halaman susulan hasMore %s: leftSeqs menjadi %i", (hasMore, expected) => {
    const known = { ...begin(ANI), syncedSeq: 2, leftSeqs: { [BUDI]: 100 } };
    const page = { messages: [{ ...message(3), conversationId: known.id }], hasMore };
    expect(addNewerPage(known, page).conversation.leftSeqs).toEqual({ [BUDI]: expected });
  });
});
