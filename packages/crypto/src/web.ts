import type { RunCrypto } from "./index.ts";

type Exports = {
  memory: WebAssembly.Memory;
  allocate(length: number): number;
  release(start: number, length: number): void;
  run(start: number, length: number): bigint;
};

/** Menyiapkan `crypto.wasm` untuk web, desktop, dan Node. */
export async function loadCrypto(wasm: BufferSource): Promise<RunCrypto> {
  const { instance } = await WebAssembly.instantiate(wasm, {
    chatara: {
      random: (start: number, length: number) => {
        const target = view(start, length);
        // Browser membatasi 65.536 byte sekali minta.
        for (let at = 0; at < length; at += 65_536) {
          crypto.getRandomValues(target.subarray(at, at + 65_536));
        }
      },
    },
  });
  const { memory, allocate, release, run } = instance.exports as Exports;
  const view = (start: number, length: number) =>
    new Uint8Array(memory.buffer, start >>> 0, length >>> 0);

  return (request) => {
    const bytes = new TextEncoder().encode(request);
    const start = allocate(bytes.length);
    view(start, bytes.length).set(bytes);
    const answer = run(start, bytes.length);
    release(start, bytes.length);
    bytes.fill(0);

    const answerStart = Number(answer >> 32n);
    const answerLength = Number(answer & 0xffff_ffffn);
    const text = new TextDecoder().decode(view(answerStart, answerLength));
    release(answerStart, answerLength);
    return text;
  };
}
