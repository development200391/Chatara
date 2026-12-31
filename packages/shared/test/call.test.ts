import { describe, expect, test } from "vitest";
import {
  callRecordSchema,
  callReplySchema,
  callSignalSchema,
  startCallSchema,
} from "../src/call.ts";

const id = "0190a1b2-c3d4-7e5f-8a6b-0123456789ab";
const call = { id, conversationId: id, kind: "voice" };

describe("startCallSchema", () => {
  test.each(["voice", "video"])("menerima panggilan %s", (kind) => {
    expect(startCallSchema.parse({ ...call, kind })).toEqual({ ...call, kind });
  });

  test.each([
    { kind: "lain" },
    { kind: undefined },
    { id: "bukan-id" },
    { conversationId: undefined },
  ])("menolak %o", (wrong) => {
    expect(startCallSchema.safeParse({ ...call, ...wrong }).success).toBe(false);
  });
});

describe("callSignalSchema", () => {
  const accepts = (data: unknown) => callSignalSchema.safeParse({ callId: id, data }).success;

  test("data 1 sampai 65.536 huruf", () => {
    expect(accepts("a")).toBe(true);
    expect(accepts("a".repeat(65_536))).toBe(true);
    expect(accepts("")).toBe(false);
    expect(accepts("a".repeat(65_537))).toBe(false);
    expect(accepts({})).toBe(false);
  });
});

describe("callRecordSchema", () => {
  const record = { id, kind: "video", outcome: "answered", seconds: 0 };

  test.each(["answered", "missed", "declined", "busy"])("menerima hasil %s", (outcome) => {
    expect(callRecordSchema.parse({ ...record, outcome })).toEqual({ ...record, outcome });
  });

  test.each([
    { seconds: -1 },
    { seconds: 1.5 },
    { outcome: "lain" },
    { kind: "lain" },
    { id: undefined },
    { id: "x" },
  ])("menolak %o", (wrong) => {
    expect(callRecordSchema.safeParse({ ...record, ...wrong }).success).toBe(false);
  });
});

describe("callReplySchema", () => {
  test("menerima balasan berhasil dan gagal busy", () => {
    const ok = { ok: true, iceServers: [{ urls: ["turn:a"], username: "u", credential: "c" }] };
    expect(callReplySchema.parse(ok)).toEqual(ok);
    const busy = { ok: false, error: "busy", message: "Sedang di panggilan lain." };
    expect(callReplySchema.parse(busy)).toEqual(busy);
    expect(callReplySchema.safeParse({ ok: true }).success).toBe(false);
  });
});
