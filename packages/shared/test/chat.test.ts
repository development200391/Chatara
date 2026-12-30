import { describe, expect, test } from "vitest";
import {
  addMembersSchema,
  GROUP_MAX,
  groupEventSchema,
  openConversationSchema,
  TITLE_MAX,
  updateMemberSchema,
} from "../src/chat.ts";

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

  test("pesan sistem: jenis yang dikenal saja", () => {
    expect(groupEventSchema.safeParse({ type: "role", userId: id, role: "admin" }).success).toBe(
      true,
    );
    expect(groupEventSchema.safeParse({ type: "lain" }).success).toBe(false);
  });
});
