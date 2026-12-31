import type { Member, User } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import { isOwnPhone, parseOtherPhone, peopleFrom } from "../src/people.ts";
import type { Chat } from "../src/store.ts";
import { conversation, USER } from "./storeContract.ts";

const OWN = "+6281100000000";

describe("parseOtherPhone", () => {
  test("nomor dirapikan", () => {
    expect(parseOtherPhone("0812-3456-7890", OWN)).toBe("+6281234567890");
  });

  test.each([
    ["112", "Nomornya belum benar"],
    ["0811 0000 0000", "Itu nomormu sendiri."],
  ])("%s ditolak", (value, message) => {
    expect(() => parseOtherPhone(value, OWN)).toThrow(message);
  });
});

test("peopleFrom: tanpa dobel, nama kontak didahulukan, grup tidak ikut", () => {
  const user = (id: string, name: string): Member => ({
    id,
    phone: OWN,
    name,
    about: null,
    avatarKey: null,
    deliveredSeq: 0,
    readSeq: 0,
    role: "member",
  });
  const chat = (other: Member, type: "direct" | "group" = "direct"): Chat => ({
    conversation: {
      ...conversation(other.id),
      type,
      hasOlder: false,
      members: [user(USER, "Ani"), other],
    },
    last: undefined,
    unread: 0,
  });
  const chats = [
    chat(user("budi", "Budi")),
    chat(user("sari", "Sari")),
    chat(user("dodi", "Dodi"), "group"),
  ];
  const friend = (id: string, contactName: string) => ({
    user: user(id, "Profil") as User,
    contactName,
  });

  const people = peopleFrom(chats, [friend("budi", "Zaki"), friend("citra", "Citra")], USER);
  expect(people.map((each) => [each.user.id, each.contactName])).toEqual([
    ["citra", "Citra"],
    ["sari", "Sari"],
    ["budi", "Zaki"],
  ]);
});

test("peopleFrom: yang diblokir tidak ikut, juga kalau ada di kontak", () => {
  const user = (id: string): Member => ({
    id,
    phone: OWN,
    name: id,
    about: null,
    avatarKey: null,
    role: "member",
    deliveredSeq: 0,
    readSeq: 0,
  });
  const chat = (id: string, isBlocked: boolean): Chat => ({
    conversation: {
      ...conversation(id),
      hasOlder: false,
      members: [user(USER), user(id)],
      isBlocked,
    },
    last: undefined,
    unread: 0,
  });
  const friends = ["budi", "sari"].map((id) => ({ user: user(id) as User, contactName: id }));
  const chats = [chat("budi", true), chat("dodi", true), chat("eka", false)];
  expect(peopleFrom(chats, friends, USER).map((each) => each.user.id)).toEqual(["eka", "sari"]);
});

test.each([
  ["081100000000", true],
  [OWN, true],
  ["0811 0000 0000", true],
  ["+62 811-0000-0000", true],
  ["081200000000", false],
  ["", false],
  ["bukan nomor", false],
  ["+", false],
])("isOwnPhone %j: %s", (value, expected) => {
  expect(isOwnPhone(value, OWN)).toBe(expected);
});

test("peopleFrom: akun yang dihapus tidak ikut", () => {
  const member = (id: string, phone: string | null): Member => ({
    id,
    phone,
    name: id,
    about: null,
    avatarKey: null,
    role: "member",
    deliveredSeq: 0,
    readSeq: 0,
  });
  const chat: Chat = {
    conversation: {
      ...conversation("budi"),
      hasOlder: false,
      members: [member(USER, OWN), member("budi", null)],
    },
    last: undefined,
    unread: 0,
  };
  expect(peopleFrom([chat], [], USER)).toEqual([]);
});
