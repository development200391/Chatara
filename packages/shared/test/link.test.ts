import { expect, test } from "vitest";
import { createLinkSchema, linkFromQr, linkToQr } from "../src/index.ts";

const code = "Ab3_-xYz09Ab3_-xYz09Qw";
const identityKey = `${"A".repeat(41)}+/`;
const prekey = "b".repeat(43);
const link = { code, identityKey, prekey };

test("isi QR kembali menjadi kode dan kuncinya", () => {
  expect(linkToQr(link)).toBe(`chatara:masuk:${code}:${identityKey}:${prekey}`);
  expect(linkFromQr(linkToQr(link))).toEqual(link);
});

test("teks yang bukan QR masuk Chatara diabaikan", () => {
  const qr = linkToQr(link);
  const wrong = [
    "",
    "halo",
    code,
    "https://contoh.com",
    `https://contoh.com/${qr}`,
    `chatara:undang:${code}:${identityKey}:${prekey}`,
    "chatara:masuk:",
    // Format lama tanpa kunci.
    `chatara:masuk:${code}`,
    `chatara:masuk:${code}:${identityKey}`,
    `chatara:masuk:${code}::${prekey}`,
    `chatara:masuk::${identityKey}:${prekey}`,
    ` ${qr}`,
    `${qr} `,
    `${qr}\n`,
    qr.toUpperCase(),
    ...[code.slice(1), `${code}a`, `${code.slice(1)}+`, `${code.slice(1)}=`].map((bad) =>
      linkToQr({ ...link, code: bad }),
    ),
    ...[prekey.slice(1), `${prekey}a`, `${prekey}=`, `${prekey.slice(1)}-`].flatMap((bad) => [
      linkToQr({ ...link, identityKey: bad }),
      linkToQr({ ...link, prekey: bad }),
    ]),
  ];
  for (const text of wrong) expect(linkFromQr(text), JSON.stringify(text)).toBeUndefined();
});

test("meminta kode QR butuh perangkat dengan nama", () => {
  expect(createLinkSchema.safeParse({ device: { platform: "web", name: "Chrome" } }).success).toBe(
    true,
  );
  for (const body of [{}, { device: { platform: "web", name: "  " } }]) {
    expect(createLinkSchema.safeParse(body).success).toBe(false);
  }
});
