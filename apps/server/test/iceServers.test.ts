import { createHmac } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { iceServersFor } from "../src/calls/iceServers.ts";

const turn = { urls: ["turn:turn.contoh.id:3478", "turns:turn.contoh.id:5349"], secret: "rahasia" };

afterEach(() => vi.useRealTimers());

test("tanpa server TURN daftarnya kosong", () => {
  expect(iceServersFor("pengguna", undefined)).toEqual([]);
});

test("izin berlaku 12 jam dan ditandatangani dengan HMAC-SHA1", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_500);
  const username = `${1_800_000_000 + 12 * 3600}:pengguna`;
  const credential = createHmac("sha1", turn.secret).update(username).digest("base64");
  expect(iceServersFor("pengguna", turn)).toStrictEqual([
    { urls: turn.urls, username, credential },
  ]);
});
