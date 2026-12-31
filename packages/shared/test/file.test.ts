import { describe, expect, test } from "vitest";
import { newMessageSchema } from "../src/chat.ts";
import { FILE_MAX, requestUploadSchema, sealedSize } from "../src/file.ts";

const id = "01890a5d-ac96-774b-bcce-b302099a8057";
const v4 = "550e8400-e29b-41d4-a716-446655440000";

describe("requestUploadSchema", () => {
  const accepts = (value: object) =>
    requestUploadSchema.safeParse({ id, size: 1, ...value }).success;

  test("ukuran 1 sampai ukuran terkunci file sebesar FILE_MAX diterima", () => {
    expect(accepts({ size: 1 })).toBe(true);
    expect(accepts({ size: sealedSize(FILE_MAX) })).toBe(true);
  });

  test.each([
    { id: v4 },
    { id: "abc" },
    { id: undefined },
    { size: 0 },
    { size: -1 },
    { size: 1.5 },
    { size: "5" },
    { size: sealedSize(FILE_MAX) + 1 },
  ])("menolak %o", (wrong) => {
    expect(accepts(wrong)).toBe(false);
  });
});

describe("newMessageSchema", () => {
  const text = { id, conversationId: v4, kind: "text", enc: 1, payload: "halo", roster: "v1" };
  const accepts = (value: object) => newMessageSchema.safeParse(value).success;

  test.each(["image", "video", "file", "voice"])("%s wajib punya fileId", (kind) => {
    expect(accepts({ ...text, kind, fileId: id })).toBe(true);
    expect(accepts({ ...text, kind })).toBe(false);
    expect(accepts({ ...text, kind, fileId: v4 })).toBe(false);
  });

  test("teks tidak boleh punya fileId", () => {
    expect(accepts(text)).toBe(true);
    expect(accepts({ ...text, fileId: id })).toBe(false);
  });

  test("jenis yang tidak dikenal ditolak", () => {
    for (const kind of ["sticker", "audio", "system", ""]) {
      expect(accepts({ ...text, kind })).toBe(false);
      expect(accepts({ ...text, kind, fileId: id })).toBe(false);
    }
  });
});
