import { expect, test } from "vitest";
import {
  addPrekeysSchema,
  claimPrekeysSchema,
  clearInboxSchema,
  envelopeSchema,
  KEYS_AT_ONCE,
  PREKEY_MAX,
  prekeySchema,
  publicKeySchema,
  registerKeysSchema,
  sendEnvelopesSchema,
} from "../src/index.ts";

const key = `${"A".repeat(41)}+/`;
const signature = "s".repeat(86);
const prekey = { key, signature };
const deviceId = "01890a5d-ac96-774b-bcce-b302099a8057";
const message = { type: 0, body: "isi" };
const ok = (schema: { safeParse: (input: unknown) => { success: boolean } }, input: unknown) =>
  schema.safeParse(input).success;

const badOf = (good: string) => [
  "",
  good.slice(1),
  `${good}A`,
  `${good}=`,
  `${good.slice(1)}=`,
  `${good.slice(1)}-`,
  `${good.slice(1)}_`,
  `${good.slice(1)} `,
];

test("kunci 43 karakter dan tanda tangan 86 karakter base64 tanpa =", () => {
  expect(ok(publicKeySchema, key)).toBe(true);
  expect(ok(prekeySchema, prekey)).toBe(true);
  for (const bad of badOf(key)) {
    expect(ok(publicKeySchema, bad), bad).toBe(false);
  }
  for (const bad of badOf(signature)) {
    expect(ok(prekeySchema, { key, signature: bad }), bad).toBe(false);
  }
});

test("daftar kunci: isReset bawaannya false, semua isian wajib", () => {
  const keys = { accountKey: key, identityKey: key, signingKey: key, certificate: signature };
  expect(registerKeysSchema.parse(keys).isReset).toBe(false);
  expect(registerKeysSchema.parse({ ...keys, isReset: true }).isReset).toBe(true);
  for (const name of Object.keys(keys)) {
    expect(ok(registerKeysSchema, { ...keys, [name]: undefined }), name).toBe(false);
  }
  expect(ok(registerKeysSchema, { ...keys, certificate: key })).toBe(false);
});

test("batas jumlah kunci sekali pakai dan perangkat", () => {
  const many = <T>(count: number, item: T) => Array.from({ length: count }, () => item);
  expect(ok(addPrekeysSchema, { prekeys: [] })).toBe(true);
  expect(ok(addPrekeysSchema, { prekeys: many(PREKEY_MAX, prekey), fallback: prekey })).toBe(true);
  expect(ok(addPrekeysSchema, { prekeys: many(PREKEY_MAX + 1, prekey) })).toBe(false);
  const lists = [
    (count: number) => ok(claimPrekeysSchema, { deviceIds: many(count, deviceId) }),
    (count: number) => ok(clearInboxSchema, { ids: many(count, deviceId) }),
    (count: number) =>
      ok(sendEnvelopesSchema, { envelopes: many(count, { ...message, deviceId }) }),
  ];
  for (const accepts of lists) {
    expect([0, 1, KEYS_AT_ONCE, KEYS_AT_ONCE + 1].map(accepts)).toEqual([false, true, true, false]);
  }
});

test("kiriman: isi 1 sampai 8192 karakter, type hanya 0 atau 1", () => {
  for (const good of [message, { type: 1, body: "x".repeat(8192) }]) {
    expect(ok(envelopeSchema, good)).toBe(true);
  }
  for (const bad of [
    { type: 0, body: "" },
    { type: 0, body: "x".repeat(8193) },
    { type: 2, body: "isi" },
    { type: "0", body: "isi" },
    { body: "isi" },
  ]) {
    expect(ok(envelopeSchema, bad), JSON.stringify(bad).slice(0, 40)).toBe(false);
  }
});
