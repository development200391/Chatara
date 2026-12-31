import { CryptoError, type FileSecret, type RunCrypto } from "./index.ts";

type Exports = {
  memory: WebAssembly.Memory;
  allocate(length: number): number;
  release(start: number, length: number): void;
  run(start: number, length: number): bigint;
  file_start(key: number, isSealing: number): number;
  file_push(cipher: number, start: number, length: number, isLast: number): bigint;
  file_finish(cipher: number, digest: number): void;
};

export interface WebCrypto {
  run: RunCrypto;
  sealFile(file: Blob): Promise<{ sealed: Blob } & FileSecret>;
  /** Gagal kalau isinya bukan yang dikirim. */
  openFile(sealed: Blob, secret: FileSecret): Promise<Blob>;
}

const CHUNK = 64 * 1024;
const TAG = 16;
/** Banyaknya potongan yang dimuat ke memori sekaligus. */
const CHUNKS_AT_ONCE = 16;

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, "");

/** Kuncinya datang dari pesan orang lain, jadi bentuknya diperiksa. */
function readKey(text: string) {
  if (!/^[A-Za-z0-9+/]{43}$/.test(text)) throw new CryptoError("invalid_key");
  return Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
}

/** Menyiapkan `crypto.wasm` untuk web, desktop, dan Node. */
export async function loadCrypto(wasm: BufferSource): Promise<WebCrypto> {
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
  const { memory, allocate, release, run, file_start, file_push, file_finish } =
    instance.exports as Exports;
  const view = (start: number, length: number) =>
    new Uint8Array(memory.buffer, start >>> 0, length >>> 0);

  /** Menaruh `bytes` di memori pustakanya selama `use` berjalan. */
  function lend<T>(bytes: Uint8Array, use: (start: number) => T): T {
    const start = allocate(bytes.length);
    try {
      view(start, bytes.length).set(bytes);
      return use(start);
    } finally {
      release(start, bytes.length);
    }
  }

  /** Menyalin jawabannya keluar, lalu mengosongkan tempatnya. */
  function take(answer: bigint) {
    const start = Number(answer >> 32n);
    const length = Number(answer & 0xffff_ffffn);
    const bytes = view(start, length).slice();
    release(start, length);
    return bytes;
  }

  async function convert(source: Blob, key: Uint8Array, isSealing: boolean) {
    const step = CHUNKS_AT_ONCE * (isSealing ? CHUNK : CHUNK + TAG);
    const cipher = lend(key, (start) => file_start(start, Number(isSealing)));
    const digest = allocate(32);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let isGenuine = true;
    let at = 0;
    try {
      // Selalu ada satu potongan, juga untuk file kosong.
      do {
        const piece = new Uint8Array(await source.slice(at, at + step).arrayBuffer());
        const isLast = Number(at + step >= source.size);
        const answer = lend(piece, (start) => file_push(cipher, start, piece.length, isLast));
        if (answer === 0n) isGenuine = false;
        else parts.push(take(answer));
        at += step;
      } while (at < source.size && isGenuine);
    } finally {
      file_finish(cipher, digest);
    }
    const found = toBase64(view(digest, 32));
    release(digest, 32);
    if (!isGenuine) throw new CryptoError("undecryptable");
    return { blob: new Blob(parts, { type: source.type }), digest: found };
  }

  return {
    run(request) {
      const bytes = new TextEncoder().encode(request);
      const answer = take(lend(bytes, (start) => run(start, bytes.length)));
      bytes.fill(0);
      return new TextDecoder().decode(answer);
    },
    async sealFile(file) {
      const key = crypto.getRandomValues(new Uint8Array(32));
      const { blob, digest } = await convert(file, key, true);
      return { sealed: blob, key: toBase64(key), digest };
    },
    async openFile(sealed, { key, digest }) {
      const { blob, digest: found } = await convert(sealed, readKey(key), false);
      if (found !== digest) throw new CryptoError("undecryptable");
      return blob;
    },
  };
}
