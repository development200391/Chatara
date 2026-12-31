import { formatPhone, type GroupEvent, type Member } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import {
  currentMembers,
  describeEvent,
  hasAccount,
  nameOf,
  phoneOf,
  roleOf,
  senderNameOf,
} from "../src/group.ts";
import type { LocalConversation } from "../src/store.ts";
import { conversation, pending, USER } from "./storeContract.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ME = uuid(0);
const member = (n: number, name: string, role: Member["role"] = "member"): Member => ({
  id: uuid(n),
  phone: "+6281234567890",
  name,
  about: null,
  avatarKey: null,
  deliveredSeq: 0,
  readSeq: 0,
  role,
});
const group: LocalConversation = {
  ...conversation(),
  type: "group",
  hasOlder: false,
  members: [
    member(0, "Ani", "admin"),
    member(1, "Sari"),
    member(2, "budi"),
    member(3, "Citra", "admin"),
    member(4, "Dodi", "left"),
    member(5, "Eka"),
  ],
};

const say = (payload: GroupEvent | string, senderId = uuid(1)) => {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return describeEvent({ ...pending("p1"), kind: "system", senderId, payload: text }, group, ME);
};
const added = (...ids: number[]) => say({ type: "added", userIds: ids.map(uuid) });

describe("describeEvent", () => {
  test.each<[GroupEvent, string]>([
    [{ type: "created", title: "Arisan" }, 'membuat grup "Arisan"'],
    [{ type: "renamed", title: "Arisan" }, 'mengganti judul menjadi "Arisan"'],
    [{ type: "photo", isRemoved: false }, "mengganti foto grup"],
    [{ type: "photo", isRemoved: true }, "menghapus foto grup"],
    [{ type: "added", userIds: [uuid(2)] }, "menambahkan budi"],
    [{ type: "removed", userId: uuid(2) }, "mengeluarkan budi"],
    [{ type: "left" }, "keluar"],
    [{ type: "role", userId: uuid(2), role: "admin" }, "menjadikan budi admin"],
    [{ type: "role", userId: uuid(2), role: "member" }, "mencabut peran admin budi"],
  ])("%o", (event, sentence) => {
    expect(say(event)).toBe(`Sari ${sentence}`);
    expect(say(event, ME)).toBe(`Kamu ${sentence}`);
  });

  test("diri sendiri sebagai sasaran, yang sudah keluar, dan yang tidak dikenal", () => {
    expect(say({ type: "removed", userId: ME })).toBe("Sari mengeluarkan kamu");
    expect(say({ type: "left" }, uuid(4))).toBe("Dodi keluar");
    expect(say({ type: "removed", userId: uuid(9) }, uuid(8))).toBe(
      "Mantan anggota mengeluarkan Mantan anggota",
    );
  });

  test.each([
    [[1], "Sari"],
    [[1, 2], "Sari dan budi"],
    [[1, 2, 3], "Sari, budi, dan Citra"],
    [[1, 2, 3, 4], "Sari, budi, Citra, dan Dodi"],
    [[1, 2, 3, 4, 5], "Sari, budi, Citra, Dodi, dan Eka"],
  ])("daftar nama %j", (ids, names) => {
    expect(added(...ids)).toBe(`Sari menambahkan ${names}`);
  });

  test.each(["{rusak", "null", '{"type":"baru"}', '{"type":"added"}'])("isi %s", (payload) => {
    expect(say(payload)).toBe("Grup ini diperbarui");
  });
});

test("currentMembers: admin dulu lalu abjad, tanpa yang sudah keluar", () => {
  expect(currentMembers(group).map((each) => each.name)).toEqual([
    "Ani",
    "Citra",
    "budi",
    "Eka",
    "Sari",
  ]);
  expect(group.members[1]?.name).toBe("Sari");
});

test("roleOf dan senderNameOf", () => {
  expect(roleOf(group, uuid(4))).toBe("left");
  expect(roleOf(group, USER)).toBeUndefined();
  expect(senderNameOf(group, uuid(4))).toBe("Dodi");
  expect(senderNameOf(group, USER)).toBe("Mantan anggota");
});

describe("akun yang dihapus", () => {
  const gone = { ...member(2, "budi"), phone: null, name: null };
  const without = {
    ...group,
    members: group.members.map((each) => (each.id === gone.id ? gone : each)),
  };

  test("hasAccount dan phoneOf", () => {
    expect([hasAccount(gone), hasAccount(member(1, "Sari"))]).toEqual([false, true]);
    expect(phoneOf(gone)).toBeUndefined();
    expect(phoneOf(member(1, "Sari"))).toBe(formatPhone("+6281234567890"));
  });

  test("nameOf: nama, lalu nomor, lalu Akun dihapus", () => {
    const sari = member(1, "Sari");
    expect(nameOf(sari)).toBe("Sari");
    expect(nameOf({ ...sari, name: null })).toBe(formatPhone("+6281234567890"));
    expect(nameOf(gone)).toBe("Akun dihapus");
  });

  test("catatan grup dan nama pengirimnya tetap terbaca", () => {
    const note = (senderId: string, event: GroupEvent) =>
      describeEvent(
        { ...pending("p1"), kind: "system", senderId, payload: JSON.stringify(event) },
        without,
        ME,
      );
    expect(senderNameOf(without, gone.id)).toBe("Akun dihapus");
    expect(note(gone.id, { type: "left" })).toBe("Akun dihapus keluar");
    expect(note(uuid(1), { type: "removed", userId: gone.id })).toBe(
      "Sari mengeluarkan Akun dihapus",
    );
  });
});
