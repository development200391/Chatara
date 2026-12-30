import { describe, expect, test } from "vitest";
import { packFile } from "../src/file.ts";
import { actionsFor, previewOf, quoteOf } from "../src/labels.ts";
import { progressOf } from "../src/receipts.ts";
import { countsAsUnread, withChanges } from "../src/rules.ts";
import type { LocalConversation, LocalMessage } from "../src/store.ts";
import { packText } from "../src/text.ts";
import { conversation, message, USER } from "./storeContract.ts";

const sent = (seq: number, extra: Partial<LocalMessage> = {}): LocalMessage => ({
  ...message(seq),
  status: "sent",
  ...extra,
});
const target = sent(1);
const edit = (seq: number, payload: string, extra: Partial<LocalMessage> = {}) =>
  sent(seq, { kind: "edit", targetId: target.id, payload, ...extra });
const remove = (seq: number, extra: Partial<LocalMessage> = {}) =>
  edit(seq, "", { kind: "delete", ...extra });
/** Belum terkirim: tanpa `seq`. */
const unsent = (change: LocalMessage, status: LocalMessage["status"] = "pending") => {
  const { seq: _, ...rest } = change;
  return { ...rest, status };
};
const applied = (...changes: LocalMessage[]) => withChanges([target], changes)[0];

describe("withChanges", () => {
  test("edit terakhir menang, apa pun urutan masukannya", () => {
    const changes = [edit(4, "tiga"), edit(2, "satu"), edit(3, "dua")];
    for (const order of [changes, changes.toReversed()]) {
      expect(applied(...order)).toEqual({
        ...target,
        payload: "tiga",
        isEdited: true,
        isChanging: false,
      });
    }
  });

  test("yang belum terkirim menang atas yang terkirim; antar sesamanya menurut ID", () => {
    const first = unsent(edit(8, "baru", { id: "b" }));
    const second = unsent(edit(9, "terbaru", { id: "c" }));
    expect(applied(first, edit(5, "lama"))).toMatchObject({ payload: "baru", isChanging: true });
    expect(applied(second, first)).toMatchObject({ payload: "terbaru" });
  });

  test("delete menang atas edit sesudahnya", () => {
    const result = applied(edit(4, "lagi"), remove(3), unsent(edit(5, "lagi")));
    expect(result).toMatchObject({ payload: "", isEdited: false, isChanging: false });
    expect(applied(unsent(remove(2)))).toMatchObject({ payload: "", isChanging: true });
  });

  test("yang failed, balasan, dan perubahan pesan lain diabaikan", () => {
    const reply = sent(2, { targetId: target.id });
    const other = edit(3, "lain", { targetId: "lain" });
    expect(applied(unsent(edit(4, "gagal"), "failed"), reply, other)).toBe(target);
    expect(applied(unsent(remove(4), "failed"), edit(2, "jadi"))).toMatchObject({
      payload: "jadi",
    });
  });

  test("edit yang isinya kosong diabaikan, hapus tetap berlaku", () => {
    expect(applied(edit(2, ""))).toBe(target);
    expect(applied(edit(2, "satu"), edit(3, ""))).toMatchObject({
      payload: "satu",
      isEdited: true,
    });
    expect(applied(edit(2, ""), remove(3), edit(4, ""))).toMatchObject({ payload: "" });
  });

  test("pesan yang sudah kosong tetap kosong", () => {
    const erased = sent(1, { payload: "" });
    expect(withChanges([erased], [edit(2, "hidup lagi")])).toEqual([erased]);
  });
});

test("countsAsUnread: edit dan delete tidak dihitung, balasan dihitung", () => {
  expect(countsAsUnread(edit(2, "x"), USER)).toBe(false);
  expect(countsAsUnread(remove(2), USER)).toBe(false);
  expect(countsAsUnread(sent(2, { targetId: target.id }), USER)).toBe(true);
});

const person = (id: string) => ({
  id,
  phone: "+6281234567890",
  name: id === USER ? "Ani" : "Budi",
  about: null,
  avatarKey: null,
  role: "member" as const,
  deliveredSeq: 9,
  readSeq: 9,
});
const chat: LocalConversation = {
  ...conversation(undefined, 9),
  members: [person(USER), person("budi")],
  hasOlder: false,
};

test("progressOf: menunggu selama editnya belum sampai", () => {
  const own = sent(1, { senderId: USER });
  expect(progressOf({ ...own, isChanging: true }, chat, USER)).toBe("pending");
  expect(progressOf({ ...own, isChanging: false }, chat, USER)).toBe("read");
});

const own = sent(1, { senderId: USER });
const photo = packFile({
  id: "01890a5d-ac96-774b-bcce-b302099a8057",
  size: 1,
  kind: "image",
  mime: "image/jpeg",
  width: 1,
  height: 1,
  preview: "",
});

test.each<[string, LocalMessage, string[]]>([
  ["teks sendiri", own, ["reply", "edit", "delete"]],
  ["foto sendiri", { ...own, kind: "image", payload: photo }, ["reply", "delete"]],
  ["pesan orang lain", target, ["reply"]],
  ["sudah dihapus", { ...own, payload: "" }, []],
  ["belum terkirim", unsent(own), []],
  ["gagal", unsent(own, "failed"), []],
])("actionsFor: %s", (_name, value, actions) => {
  expect(actionsFor(value, USER)).toEqual(actions);
});

test("quoteOf: nama pengirim, isi terakhir, dihapus, atau tidak ada", () => {
  const text = { ...target, payload: packText("Halo") };
  expect(quoteOf(text, chat, USER)).toEqual({ sender: "Budi", text: "Halo" });
  expect(quoteOf({ ...own, kind: "image", payload: photo }, chat, USER)).toEqual({
    sender: "Kamu",
    text: "Foto",
  });
  expect(quoteOf({ ...text, payload: "" }, chat, USER).text).toBe("Pesan ini dihapus");
  expect(quoteOf(undefined, chat, USER)).toEqual({ text: "Pesan lama" });
});

test("previewOf: pesan terhapus, juga yang tadinya foto", () => {
  const preview = (last: LocalMessage) => previewOf({ conversation: chat, last, unread: 0 }, USER);
  expect(preview({ ...target, payload: "" })).toBe("Pesan ini dihapus");
  expect(preview({ ...own, kind: "image", payload: "" })).toBe("Kamu: Pesan ini dihapus");
});
