import { describe, expect, test } from "vitest";
import { packText, unpackText } from "../src/text.ts";

describe("isi teks", () => {
  test("pack lalu unpack sama persis", () => {
    for (const text of ["", "halo", ' 😀 "kutip" \\ \n\t\0 مرحبا {"a":1} ', "x".repeat(4000)]) {
      expect(unpackText(packText(text))).toBe(text);
    }
  });

  test("kolom tambahan diabaikan", () => {
    expect(unpackText('{"text":"a","baru":1}')).toBe("a");
  });

  test("isi rusak: undefined", () => {
    for (const payload of [
      "",
      "halo",
      "{",
      "null",
      "1",
      '"a"',
      "[]",
      "{}",
      '{"text":1}',
      '{"text":null}',
    ]) {
      expect(unpackText(payload), payload).toBeUndefined();
    }
  });
});
