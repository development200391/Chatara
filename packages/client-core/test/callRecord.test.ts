import type { CallKind, CallOutcome } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import { callRecordOf, isMissedCall } from "../src/callRecord.ts";

const id = "0190a000-0000-7000-8000-000000000001";
const record = (outcome: CallOutcome, kind: CallKind = "voice", seconds = 0) => ({
  kind: "call" as const,
  senderId: "budi",
  payload: JSON.stringify({ id, kind, outcome, seconds }),
});

const broken = [
  "",
  "bukan JSON",
  "{}",
  "null",
  '{"kind":"voice","outcome":"missed","seconds":0}',
  '{"id":"bukan-uuid","kind":"voice","outcome":"missed","seconds":0}',
  '{"id":"0190a000-0000-7000-8000-000000000001","kind":"fax","outcome":"missed","seconds":0}',
  '{"id":"0190a000-0000-7000-8000-000000000001","kind":"voice","outcome":"hilang","seconds":0}',
  '{"id":"0190a000-0000-7000-8000-000000000001","kind":"voice","outcome":"missed","seconds":-1}',
  '{"id":"0190a000-0000-7000-8000-000000000001","kind":"voice","outcome":"missed"}',
];

describe("callRecordOf", () => {
  // [hasil, teks untuk penelepon, teks untuk yang ditelepon, tak terjawab bagi yang ditelepon]
  const cases: [CallOutcome, string, string, boolean][] = [
    ["answered", ", 3:15", ", 3:15", false],
    ["declined", " ditolak", " ditolak", false],
    ["missed", " tidak dijawab", " tak terjawab", true],
    ["busy", ", sedang sibuk", " tak terjawab", true],
  ];
  const names = { voice: "Panggilan suara", video: "Panggilan video" };

  describe.each(["voice", "video"] as const)("%s", (kind) => {
    test.each(cases)("%s", (outcome, caller, callee, isMissed) => {
      const message = record(outcome, kind, outcome === "answered" ? 195 : 0);
      expect(callRecordOf(message, "budi")).toEqual({
        kind,
        text: names[kind] + caller,
        isMissed: false,
      });
      expect(callRecordOf(message, "ani")).toEqual({ kind, text: names[kind] + callee, isMissed });
    });
  });

  test.each(broken)("payload rusak %j → undefined", (payload) => {
    expect(callRecordOf({ senderId: "budi", payload }, "ani")).toBeUndefined();
  });
});

describe("isMissedCall", () => {
  test.each([
    ["answered", false],
    ["declined", false],
    ["missed", true],
    ["busy", true],
  ] as const)("%s → %s", (outcome, expected) => {
    expect(isMissedCall(record(outcome))).toBe(expected);
  });

  test("bukan pesan call, atau payload rusak", () => {
    expect(isMissedCall({ ...record("missed"), kind: "text" })).toBe(false);
    for (const payload of broken) expect(isMissedCall({ kind: "call", payload })).toBe(false);
  });
});
