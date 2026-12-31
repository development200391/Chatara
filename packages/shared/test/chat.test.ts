import { describe, expect, test } from "vitest";
import {
  addMembersSchema,
  GROUP_MAX,
  groupEventSchema,
  isChangeKind,
  newMessageSchema,
  openConversationSchema,
  receiptSchema,
  TITLE_MAX,
  updateGroupSchema,
  updateMemberSchema,
} from "../src/chat.ts";
import { newReportSchema } from "../src/report.ts";

const id = "01890a5d-ac96-774b-bcce-b302099a8057";
const group = { type: "group", id, title: "Arisan", memberIds: [id] };
const accepts = (value: unknown) => openConversationSchema.safeParse(value).success;

describe("skema grup", () => {
  test("judul dirapikan dan anggota kembar dibuang", () => {
    const input = { ...group, title: "  Arisan  ", memberIds: [id, id] };
    expect(openConversationSchema.parse(input)).toEqual(group);
  });

  test.each([
    { title: " " },
    { title: "x".repeat(TITLE_MAX + 1) },
    { title: "a\0b" },
    { memberIds: [] },
    { memberIds: Array(GROUP_MAX).fill(id) },
    { id: "550e8400-e29b-41d4-a716-446655440000" },
  ])("menolak %o", (wrong) => {
    expect(accepts({ ...group, ...wrong })).toBe(false);
  });

  test("tambah anggota tidak boleh kosong; peran left tidak bisa diberikan", () => {
    expect(addMembersSchema.safeParse({ userIds: [] }).success).toBe(false);
    expect(updateMemberSchema.safeParse({ role: "left" }).success).toBe(false);
  });

  test("ubah grup: judul, foto, atau keduanya", () => {
    for (const value of [{ title: "Baru" }, { avatarKey: id }, { avatarKey: null }]) {
      expect(updateGroupSchema.parse(value)).toEqual(value);
    }
    expect(updateGroupSchema.parse({ title: " Baru ", avatarKey: id })).toEqual({
      title: "Baru",
      avatarKey: id,
    });
    for (const value of [{}, { lain: 1 }, { title: null }, { avatarKey: "" }]) {
      expect(updateGroupSchema.safeParse(value).success).toBe(false);
    }
  });

  test("pesan sistem foto wajib menyebut isRemoved", () => {
    for (const isRemoved of [true, false]) {
      expect(groupEventSchema.safeParse({ type: "photo", isRemoved }).success).toBe(true);
    }
    expect(groupEventSchema.safeParse({ type: "photo" }).success).toBe(false);
  });

  test("pesan sistem: jenis yang dikenal saja", () => {
    expect(groupEventSchema.safeParse({ type: "role", userId: id, role: "admin" }).success).toBe(
      true,
    );
    expect(groupEventSchema.safeParse({ type: "lain" }).success).toBe(false);
  });
});

describe("receiptSchema", () => {
  const receipt = { conversationId: id, type: "read", seq: 3 };

  test("delivered dan read diterima, ID dikecilkan", () => {
    for (const type of ["delivered", "read"]) {
      const input = { ...receipt, type, conversationId: id.toUpperCase() };
      expect(receiptSchema.parse(input)).toEqual({ ...receipt, type });
    }
  });

  test.each([
    { type: "sent" },
    { type: undefined },
    { seq: -1 },
    { seq: 1.5 },
    { seq: "3" },
    { conversationId: "abc" },
    { conversationId: undefined },
  ])("menolak %o", (wrong) => {
    expect(receiptSchema.safeParse({ ...receipt, ...wrong }).success).toBe(false);
  });
});

describe("newMessageSchema: balas, edit, dan hapus", () => {
  const text = { id, conversationId: id, kind: "text", enc: 1, payload: "halo", roster: "v1" };
  const edit = { ...text, kind: "edit", targetId: id };
  const remove = { ...edit, kind: "delete" };
  const file = { ...text, kind: "file", fileId: id };
  const valid = (value: object) => newMessageSchema.safeParse(value).success;

  test("diterima: edit, delete, dan balasan teks atau file", () => {
    for (const value of [edit, remove, { ...text, targetId: id }, { ...file, targetId: id }]) {
      expect(newMessageSchema.parse(value)).toEqual(value);
    }
  });

  test.each([
    { ...edit, targetId: undefined },
    { ...remove, targetId: undefined },
    { ...edit, targetId: "abc" },
    { ...remove, payload: "" },
    { ...edit, payload: "" },
    { ...text, payload: "" },
    { ...file, payload: "" },
    { ...text, enc: 0 },
    { ...text, roster: undefined },
    { ...text, roster: "x".repeat(65) },
    { ...edit, fileId: id },
    { ...remove, fileId: id },
    { ...text, fileId: id },
    { ...file, fileId: undefined },
  ])("ditolak %o", (value) => {
    expect(valid(value)).toBe(false);
  });

  test("isChangeKind", () => {
    expect(["edit", "delete"].map(isChangeKind)).toEqual([true, true]);
    for (const kind of ["text", "image", "system", ""]) expect(isChangeKind(kind)).toBe(false);
  });
});

describe("newReportSchema", () => {
  test.each(["spam", "scam", "harassment", "other"])("alasan %s diterima", (reason) => {
    expect(newReportSchema.parse({ userId: id, reason })).toEqual({ userId: id, reason });
  });

  test.each([{ reason: "lain" }, { reason: undefined }, { userId: "abc" }])("ditolak %o", (bad) => {
    expect(newReportSchema.safeParse({ userId: id, reason: "spam", ...bad }).success).toBe(false);
  });
});
