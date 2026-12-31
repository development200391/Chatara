import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadCrypto } from "@chatara/crypto/web";
import { sealedSize } from "@chatara/shared";
import { expect, test } from "vitest";
import { createFileSecret } from "../src/file.ts";

const wasm = readFileSync(new URL("../../crypto/lib/crypto.wasm", import.meta.url));
const CHUNK = 64 * 1024;

// Server mengunci ukuran unggahan, jadi meleset satu byte saja sudah ditolak.
test.each([0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, 2 * CHUNK + 1, 16 * CHUNK + 1])(
  "sealedSize(%i) sama dengan hasil sealFile",
  async (size) => {
    const { sealFile } = await loadCrypto(wasm);
    const { sealed } = await sealFile(new Blob([randomBytes(size)]), createFileSecret().key);
    expect(sealed.size).toBe(sealedSize(size));
  },
);
