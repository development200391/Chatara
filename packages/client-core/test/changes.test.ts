import { describe, expect, test } from "vitest";
import { packFile } from "../src/file.ts";
import { actionsFor, describeMissing, previewOf, quoteOf } from "../src/labels.ts";
import { progressOf } from "../src/receipts.ts";
import { countsAsUnread, erasedBy, isLocked, isOpened, withChanges } from "../src/rules.ts";
import type { LocalConversation, LocalMessage } from "../src/store.ts";
import { packText } from "../src/text.ts";
import { conversation, message, USER } from "./storeContract.ts";
import { uid } from "./uid.ts";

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
        editId: changes[0]?.id,
        isChanging: false,
      });
    }
  });

  test("edit diurutkan dari ID, bukan urutan server", () => {
    // Nomor dari server terbalik dari urutan penulisannya.
    const older = edit(9, "lama", { id: "a" });
    const newer = edit(2, "baru", { id: "b" });
    expect(applied(newer, older)).toMatchObject({ payload: "baru" });
    expect(applied(older, newer)).toMatchObject({ payload: "baru" });
    const waiting = unsent(edit(3, "terbaru", { id: "c" }));
    expect(applied(waiting, newer)).toMatchObject({ payload: "terbaru", isChanging: true });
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

  test("kosong tanpa perintah hapus: isinya tidak tersedia, bukan dihapus", () => {
    const erased = sent(1, { payload: "" });
    for (const changes of [[], [edit(2, "hidup lagi")]]) {
      const [result] = withChanges([erased], changes);
      expect(result).toEqual({ ...erased, isMissing: true });
      expect(describeMissing(result as LocalMessage)).toBe("Isi pesan ini tidak tersedia");
    }
  });

  test("kosong dengan perintah hapus: memang dihapus", () => {
    const erased = sent(1, { payload: "" });
    const [result] = withChanges([erased], [remove(2)]);
    expect(result).toEqual(erased);
    expect(describeMissing(result as LocalMessage)).toBe("Pesan ini dihapus");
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
/** File hanya dikenali kalau ID pesannya sah. */
const ownPhoto = { ...own, id: uid("foto"), kind: "image" };
const photo = packFile({
  id: uid("foto"),
  size: 1,
  kind: "image",
  mime: "image/jpeg",
  width: 1,
  height: 1,
  preview: "",
  secret: { key: "A".repeat(43), digest: "" },
});

test.each<[string, LocalMessage, string[]]>([
  ["teks sendiri", own, ["reply", "edit", "delete"]],
  ["foto sendiri", { ...ownPhoto, payload: photo }, ["reply", "delete"]],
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
  expect(quoteOf({ ...ownPhoto, payload: photo }, chat, USER)).toEqual({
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

describe("pesan terkunci", () => {
  const locked = sent(1, { enc: 1, payload: "kunci" });

  test("isOpened dan isLocked: yang sudah dihapus tidak dianggap terkunci", () => {
    expect([isOpened(target), isLocked(target)]).toEqual([true, false]);
    expect([isOpened(locked), isLocked(locked)]).toEqual([false, true]);
    expect(isLocked({ enc: 1, payload: "" })).toBe(false);
  });

  test("withChanges: perubahan yang terkunci atau dari orang lain diabaikan", () => {
    const sealedEdit = edit(2, "kunci", { enc: 1 });
    const sealedRemove = remove(3, { enc: 1, payload: "kunci" });
    expect(applied(sealedEdit, sealedRemove)).toBe(target);
    expect(applied(edit(2, "x", { senderId: USER }), remove(3, { senderId: USER }))).toBe(target);
    // Hapus dari orang lain tidak mengalahkan edit pemiliknya.
    expect(applied(remove(2, { senderId: USER }), edit(3, "sah"))).toMatchObject({
      payload: "sah",
    });
  });

  test("withChanges: edit yang terbuka membuat pesan terkunci bisa dibaca", () => {
    const [result] = withChanges([locked], [edit(2, "baru")]);
    expect(result).toMatchObject({ enc: 0, payload: "baru" });
  });

  test("erasedBy: hanya pesan dan editan milik pengirim perintahnya", () => {
    const isErased = erasedBy([remove(9)]);
    expect(isErased(target)).toBe(true);
    expect(isErased(edit(2, "x"))).toBe(true);
    expect(isErased(sent(2, { targetId: target.id }))).toBe(false);
    expect(isErased({ ...target, senderId: USER })).toBe(false);
    expect(isErased(edit(2, "x", { senderId: USER }))).toBe(false);
    expect(erasedBy([])(target)).toBe(false);
  });

  test("describeMissing, tindakan, dan ringkasan", () => {
    expect(describeMissing(target)).toBeUndefined();
    expect(describeMissing(locked)).toBe("Pesan ini belum bisa dibuka");
    expect(describeMissing({ ...locked, payload: "" })).toBe("Pesan ini dihapus");
    expect(actionsFor(locked, "budi")).toEqual([]);
    expect(actionsFor(locked, USER)).toEqual([]);
    const chat = { conversation: { ...conversation(), hasOlder: false }, unread: 0 };
    expect(previewOf({ ...chat, last: locked }, USER)).toBe("Pesan ini belum bisa dibuka");
    expect(quoteOf(locked, chat.conversation, USER).text).toBe("Pesan ini belum bisa dibuka");
  });
});
