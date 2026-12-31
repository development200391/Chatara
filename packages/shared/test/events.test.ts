import { describe, expect, test } from "vitest";
import {
  callEndSchema,
  conversationUpdateSchema,
  incomingCallSchema,
  memberReceiptSchema,
  memberSchema,
  personSchema,
  rosterSchema,
  serverEventSchemas,
  typingSchema,
  userSchema,
} from "../src/index.ts";

const id = "01890a5d-ac96-774b-bcce-b302099a8057";
const otherId = "01890a5d-ac96-774b-bcce-b302099a8058";
const at = "2026-01-02T03:04:05.000Z";

const user = { id, phone: "+6281234567890", name: null, about: null, avatarKey: otherId };
const member = { ...user, role: "member", deliveredSeq: 0, readSeq: 0 };
const conversation = {
  id,
  type: "group",
  title: "Arisan",
  avatarKey: null,
  lastSeq: 1,
  joinedSeq: 0,
  members: [member],
  isBlocked: false,
};
const message = {
  id,
  conversationId: id,
  seq: 1,
  senderId: id,
  kind: "text",
  targetId: null,
  enc: 1,
  payload: "isi",
  createdAt: at,
};
const update = { conversation, messages: [message] };
const receipt = { conversationId: id, userId: otherId, type: "read", seq: 1 };
const typing = { conversationId: id, userId: otherId };
const call = { id, conversationId: id, kind: "voice", callerId: otherId };
const end = { callId: id, outcome: "missed" };

/** Satu contoh sah dan beberapa yang rusak untuk setiap event. */
const events: Record<keyof typeof serverEventSchemas, [unknown, unknown[]]> = {
  "message:new": [
    message,
    [
      { ...message, id: "abc" },
      { ...message, senderId: "../x" },
      { ...message, seq: -1 },
    ],
  ],
  "conversation:updated": [
    update,
    [
      { conversation },
      { ...update, conversation: { ...conversation, id: "abc" } },
      { ...update, messages: [{ ...message, conversationId: "abc" }] },
    ],
  ],
  "receipt:new": [
    receipt,
    [
      { ...receipt, userId: "abc" },
      { ...receipt, type: "sent" },
    ],
  ],
  presence: [
    { userId: id, isOnline: false, lastSeenAt: at },
    [
      { userId: "abc", isOnline: true, lastSeenAt: null },
      { userId: id, isOnline: true },
    ],
  ],
  typing: [typing, [{ ...typing, userId: "abc" }, { userId: id }]],
  "user:updated": [
    user,
    [
      { ...user, id: "abc" },
      { ...user, avatarKey: "../../x" },
    ],
  ],
  "call:incoming": [
    call,
    [
      { ...call, callerId: "abc" },
      { ...call, kind: "lain" },
    ],
  ],
  "call:answered": [id, ["abc", "", { callId: id }]],
  "call:signal": [
    { callId: id, data: "x" },
    [
      { callId: "abc", data: "x" },
      { callId: id, data: "" },
    ],
  ],
  "call:ended": [
    end,
    [
      { ...end, callId: "abc" },
      { ...end, outcome: "lain" },
    ],
  ],
};

describe("serverEventSchemas", () => {
  test.each(Object.entries(events))("%s", (name, [good, bad]) => {
    const schema = serverEventSchemas[name as keyof typeof serverEventSchemas];
    expect(schema.safeParse(good).success).toBe(true);
    for (const value of [...bad, undefined, null]) {
      expect(schema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });

  test.each(["../../x", "abc", "", `${id}/..`])("avatarKey %j ditolak", (avatarKey) => {
    const bad = [
      serverEventSchemas["user:updated"].safeParse({ ...user, avatarKey }),
      conversationUpdateSchema.safeParse({
        ...update,
        conversation: { ...conversation, avatarKey },
      }),
      conversationUpdateSchema.safeParse({
        ...update,
        conversation: { ...conversation, members: [{ ...member, avatarKey }] },
      }),
    ];
    expect(bad.map((result) => result.success)).toEqual([false, false, false]);
  });

  test("ID dari luar dikecilkan", () => {
    const upper = id.toUpperCase();
    expect(typingSchema.parse({ conversationId: upper, userId: upper })).toEqual({
      conversationId: id,
      userId: id,
    });
    expect(memberReceiptSchema.parse({ ...receipt, userId: upper }).userId).toBe(id);
    expect(incomingCallSchema.parse({ ...call, callerId: upper }).callerId).toBe(id);
    expect(callEndSchema.parse({ ...end, callId: upper }).callId).toBe(id);
  });
});

test("akun yang dihapus: phone null diterima untuk orang lain, bukan untuk diri sendiri", () => {
  const gone = { ...user, phone: null };
  expect(userSchema.safeParse(gone).success).toBe(false);
  expect(personSchema.safeParse(gone).success).toBe(true);
  expect(memberSchema.safeParse({ ...member, phone: null }).success).toBe(true);
  expect(serverEventSchemas["user:updated"].safeParse(gone).success).toBe(true);
});

describe("rosterSchema", () => {
  const key = (letter: string) => letter.repeat(43);
  const device = (deviceId: string, letter: string) => ({
    deviceId,
    identityKey: key(letter),
    signingKey: key("S"),
    certificate: "c".repeat(86),
  });
  const first = device(id, "A");
  const second = device(otherId, "B");
  const person = (userId: string, ...devices: unknown[]) => ({
    userId,
    accountKey: key("K"),
    devices,
  });
  const accepts = (...people: unknown[]) =>
    rosterSchema.safeParse({ version: "v1", people }).success;

  test("daftar yang wajar diterima", () => {
    expect(accepts()).toBe(true);
    expect(accepts(person(id))).toBe(true);
    expect(accepts(person(id, first, second), person(otherId))).toBe(true);
    expect(accepts(person(id, first), person(otherId, second))).toBe(true);
  });

  test("orang ganda ditolak", () => {
    expect(accepts(person(id, first), person(id, second))).toBe(false);
  });

  const sameDevice = { ...second, deviceId: first.deviceId };
  const sameKey = { ...second, identityKey: first.identityKey };

  test.each([
    ["deviceId", sameDevice],
    ["identityKey", sameKey],
  ])("%s ganda ditolak, pada satu orang maupun dua orang", (_name, copy) => {
    expect(accepts(person(id, first, copy))).toBe(false);
    expect(accepts(person(id, first), person(otherId, copy))).toBe(false);
  });
});
