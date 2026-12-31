import { formatPhone, type Member } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import { type Attachment, packFile } from "../src/file.ts";
import { createId } from "../src/id.ts";
import {
  actionsFor,
  describeChangedKeys,
  formatCount,
  formatRecoveryCode,
  formatSecurityCode,
  initialOf,
  photoOf,
  previewOf,
  titleOf,
} from "../src/labels.ts";
import type { Chat } from "../src/store.ts";
import { packText } from "../src/text.ts";
import { conversation, pending, USER } from "./storeContract.ts";

const secret = { key: "A".repeat(43), digest: "" };

const user = (id: string, name: string | null): Member => ({
  id,
  phone: "+6281234567890",
  name,
  about: null,
  avatarKey: null,
  deliveredSeq: 0,
  readSeq: 0,
  role: "member",
});

describe("titleOf", () => {
  const withMembers = (...members: Member[]) => ({
    ...conversation(),
    members,
    hasOlder: false,
  });

  test("nama lawan bicara", () => {
    const chat = withMembers(user(USER, "Ani"), user("budi", "Budi"));
    expect(titleOf(chat, USER)).toBe("Budi");
  });

  test("tanpa nama memakai nomor", () => {
    const chat = withMembers(user(USER, "Ani"), user("budi", null));
    expect(titleOf(chat, USER)).toBe(formatPhone("+6281234567890"));
  });

  test("tanpa lawan bicara", () => {
    expect(titleOf(withMembers(user(USER, "Ani")), USER)).toBe("Chat");
  });

  test("judul grup", () => {
    const chat = withMembers(user(USER, "Ani"), user("budi", "Budi"));
    expect(titleOf({ ...chat, type: "group", title: "Keluarga" }, USER)).toBe("Keluarga");
  });
});

test("photoOf: foto lawan bicara, atau foto grup", () => {
  const members = [
    { ...user(USER, "Ani"), avatarKey: "saya" },
    { ...user("budi", "Budi"), avatarKey: "budi" },
  ];
  const direct = { ...conversation(), members, hasOlder: false };
  expect(photoOf(direct, USER)).toBe("budi");
  expect(photoOf({ ...direct, members: [members[0] as Member] }, USER)).toBeNull();
  const group = { ...direct, type: "group" as const };
  expect(photoOf(group, USER)).toBeNull();
  expect(photoOf({ ...group, avatarKey: "grup" }, USER)).toBe("grup");
});

test.each([
  ["budi", "B"],
  ["🌸 ani", "A"],
  ["élan", "É"],
  ["+62 812-3456", "#"],
  ["🌸", "#"],
  ["", "#"],
])("initialOf(%j) = %s", (name, initial) => {
  expect(initialOf(name)).toBe(initial);
});

test.each([
  [1, "1"],
  [99, "99"],
  [100, "99+"],
])("formatCount(%i) = %s", (count, text) => {
  expect(formatCount(count)).toBe(text);
});

describe("previewOf", () => {
  const chat = (last: Chat["last"], lastSeq = 1): Chat => ({
    conversation: { ...conversation(undefined, lastSeq), hasOlder: false },
    last,
    unread: 0,
  });
  const from = (senderId: string, payload = packText("Halo")) =>
    chat({ ...pending("p1"), senderId, payload });

  test("belum ada pesan", () => {
    expect(previewOf(chat(undefined, 0), USER)).toBe("Belum ada pesan");
  });

  test("pesannya belum sampai di perangkat", () => {
    expect(previewOf(chat(undefined, 3), USER)).toBe("Memuat pesan");
  });

  test("gagal terkirim", () => {
    expect(previewOf(chat({ ...pending("p1"), status: "failed" }), USER)).toBe("Gagal terkirim");
  });

  test("pesan sendiri diawali Kamu", () => {
    expect(previewOf(from(USER), USER)).toBe("Kamu: Halo");
    expect(previewOf(from("budi"), USER)).toBe("Halo");
  });

  test("grup: nama pengirim di depan, pesan sistem jadi kalimat", () => {
    const inGroup = (last: Chat["last"]): Chat => ({
      conversation: { ...chat(last).conversation, type: "group", members: [user("budi", "Budi")] },
      last,
      unread: 0,
    });
    expect(previewOf(inGroup(from("budi").last), USER)).toBe("Budi: Halo");
    expect(previewOf(inGroup(from(USER).last), USER)).toBe("Kamu: Halo");
    const left = { ...pending("p1"), kind: "system" as const, payload: '{"type":"left"}' };
    expect(previewOf(inGroup({ ...left, senderId: "budi" }), USER)).toBe("Budi keluar");
  });

  test("foto ditulis Foto", () => {
    const image = (senderId: string) => {
      const file = { id: createId(), size: 1, mime: "image/jpeg" as const, width: 1, height: 1 };
      const payload = packFile({ ...file, kind: "image", preview: "", secret });
      return chat({ ...pending("p1"), kind: "image", senderId, payload });
    };
    expect(previewOf(image("budi"), USER)).toBe("Foto");
    expect(previewOf(image(USER), USER)).toBe("Kamu: Foto");
    const group = image("budi");
    const members = [user("budi", "Budi")];
    group.conversation = { ...group.conversation, type: "group", members };
    expect(previewOf(group, USER)).toBe("Budi: Foto");
  });

  const base = { id: createId(), size: 1, secret };
  test.each<[string, Attachment]>([
    [
      "Video",
      {
        ...base,
        kind: "video",
        mime: "video/mp4",
        width: 1,
        height: 1,
        preview: "",
        duration: 1,
      },
    ],
    ["Pesan suara", { ...base, kind: "voice", mime: "audio/mp4", duration: 1 }],
    ["laporan.pdf", { ...base, kind: "file", name: "laporan.pdf" }],
  ])("file ditulis %s, di grup dengan nama pengirim", (text, file) => {
    const from = (senderId: string) =>
      chat({ ...pending("p1"), kind: file.kind, senderId, payload: packFile(file) });
    expect(previewOf(from("budi"), USER)).toBe(text);
    expect(previewOf(from(USER), USER)).toBe(`Kamu: ${text}`);
    const group = from("budi");
    const members = [user("budi", "Budi")];
    group.conversation = { ...group.conversation, type: "group", members };
    expect(previewOf(group, USER)).toBe(`Budi: ${text}`);
  });

  test("isi tidak dikenal", () => {
    expect(previewOf(from("budi", "bukan JSON"), USER)).toBe("Pesan");
    expect(previewOf(from(USER, '{"foto":1}'), USER)).toBe("Kamu: Pesan");
  });
});

describe("pesan call", () => {
  const call = (senderId: string, payload: string) => ({
    ...pending("c1"),
    senderId,
    kind: "call" as const,
    payload,
    status: "sent" as const,
  });
  const missed = JSON.stringify({
    id: "0190a000-0000-7000-8000-000000000001",
    kind: "video",
    outcome: "missed",
    seconds: 0,
  });
  const preview = (senderId: string, payload: string) =>
    previewOf(
      {
        conversation: { ...conversation(undefined, 1), hasOlder: false },
        last: call(senderId, payload),
        unread: 0,
      },
      USER,
    );

  test('previewOf: catatan panggilan tanpa "Kamu:"', () => {
    expect(preview("budi", missed)).toBe("Panggilan video tak terjawab");
    expect(preview(USER, missed)).toBe("Panggilan video tidak dijawab");
    expect(preview("budi", "rusak")).toBe("Panggilan");
  });

  test("actionsFor: tidak ada tindakan", () => {
    expect(actionsFor(call("budi", missed), USER)).toEqual([]);
    expect(actionsFor(call(USER, missed), USER)).toEqual([]);
  });
});

describe("kode", () => {
  test("formatRecoveryCode: dua baris, isinya tetap", () => {
    const code = `${"a".repeat(20)}${"b".repeat(20)}`;
    expect(formatRecoveryCode(code)).toBe(`${"a".repeat(20)}\n${"b".repeat(20)}`);
  });

  test("formatSecurityCode: tiga baris berisi empat kelompok lima angka", () => {
    const code = "0123456789".repeat(6);
    const line = "01234 56789 01234 56789";
    expect(formatSecurityCode(code)).toBe([line, line, line].join("\n"));
  });

  test("describeChangedKeys: menyebut nama, juga yang sudah tidak ada", () => {
    const members = [user("budi", "Budi"), user("cici", "Cici")];
    const group = { ...conversation(), members, hasOlder: false };
    expect(describeChangedKeys(group, ["budi", "cici"])).toBe(
      "Kode keamanan Budi, Cici berubah. Biasanya karena ganti HP tanpa kode pemulihan.",
    );
    expect(describeChangedKeys(group, ["dodi"])).toContain("Mantan anggota");
  });
});
