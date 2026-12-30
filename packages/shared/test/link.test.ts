import { expect, test } from "vitest";
import { createLinkSchema, linkFromQr, linkToQr } from "../src/index.ts";

const code = "Ab3_-xYz09Ab3_-xYz09Qw";

test("isi QR kembali menjadi kodenya", () => {
  expect(linkFromQr(linkToQr(code))).toBe(code);
});

test("teks yang bukan QR masuk Chatara diabaikan", () => {
  const qr = linkToQr(code);
  const wrong = [
    "",
    "halo",
    code,
    "https://contoh.com",
    `https://contoh.com/${qr}`,
    "chatara:masuk:",
    linkToQr(code.slice(1)),
    linkToQr(`${code}a`),
    linkToQr(`${code.slice(1)}+`),
    linkToQr(`${code.slice(1)}/`),
    linkToQr(`${code.slice(1)}=`),
    linkToQr(`${code.slice(1)} `),
    ` ${qr}`,
    `${qr} `,
    `${qr}\n`,
    `chatara:masuk: ${code}`,
    qr.toUpperCase(),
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
