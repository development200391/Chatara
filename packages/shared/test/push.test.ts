import { describe, expect, test } from "vitest";
import { pushTargetSchema } from "../src/push.ts";

const target = {
  type: "web",
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  keys: { p256dh: `${"A_-9".repeat(21)}AbC`, auth: "A".repeat(22) },
};
const endpointOf = (length: number) => "https://fcm.googleapis.com/".padEnd(length, "a");
const accepts = (value: unknown) => pushTargetSchema.safeParse(value).success;

describe("pushTargetSchema", () => {
  test("menerima langganan yang benar, endpoint sampai 1024 huruf", () => {
    expect(pushTargetSchema.parse(target)).toEqual(target);
    expect(accepts({ ...target, endpoint: endpointOf(1024) })).toBe(true);
  });

  test.each(["http://fcm.googleapis.com/fcm/send/abc", "bukan alamat", endpointOf(1025)])(
    "menolak endpoint %s",
    (endpoint) => {
      expect(accepts({ ...target, endpoint })).toBe(false);
    },
  );

  test.each([
    ["p256dh", "A".repeat(86)],
    ["p256dh", "A".repeat(88)],
    ["p256dh", `${"A".repeat(86)}+`],
    ["auth", "A".repeat(21)],
    ["auth", "A".repeat(23)],
    ["auth", `${"A".repeat(21)}=`],
  ])("menolak %s yang salah: %s", (name, value) => {
    expect(accepts({ ...target, keys: { ...target.keys, [name]: value } })).toBe(false);
  });

  test("menerima token android yang benar", () => {
    const android = { type: "android", token: "cXy_1-z:APA91b".padEnd(160, "a") };
    expect(pushTargetSchema.parse(android)).toEqual(android);
  });

  test.each(["", " ".repeat(30), `${"a".repeat(20)} b`])("menolak token android '%s'", (token) => {
    expect(accepts({ type: "android", token })).toBe(false);
  });

  test("menolak jenis lain", () => {
    expect(accepts({ ...target, type: "lain" })).toBe(false);
  });
});
