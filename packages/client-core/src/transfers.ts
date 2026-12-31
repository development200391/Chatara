import type { FileSecret } from "@chatara/crypto";
import { sealedSize } from "@chatara/shared";
import { createLimiter } from "./limiter.ts";

/** Dianggap terputus kalau selama ini tidak ada kemajuan. */
const STALLED_MS = 60_000;

interface TransferOptions {
  signal: AbortSignal;
  /** Dari 0 sampai 1. */
  onProgress: (fraction: number) => void;
}

/** Yang tidak punya `secret` tidak dikunci: foto profil dan foto grup. */
export interface TransferFile {
  id: string;
  size: number;
  secret?: FileSecret;
}

/**
 * Foto profil punya nama sendiri. ID-nya datang dari server, jadi bisa saja sengaja disamakan
 * dengan file di dalam pesan.
 */
export const transferName = ({ id, secret }: Pick<TransferFile, "id" | "secret">) =>
  secret ? id : `foto:${id}`;

/**
 * Memindahkan isi file antara perangkat ini dan penyimpanan file. Berbeda di web dan mobile. Foto
 * profil dan foto grup disimpan terpisah dari file di dalam pesan.
 */
export interface FileTransport {
  /**
   * Filenya sudah ada di perangkat, disimpan dengan ID-nya. Hasilnya sidik jari isi yang terkunci.
   * Tanpa `url` filenya sudah sampai, jadi cukup sidik jarinya yang dihitung.
   */
  upload(file: TransferFile, url: string | null, options: TransferOptions): Promise<string>;
  /** Selesai begitu filenya tersimpan di perangkat, sudah terbuka. */
  download(file: TransferFile, url: string, options: TransferOptions): Promise<void>;
  /** Menghapus file di dalam pesan dari perangkat ini. */
  remove(id: string): Promise<void>;
  removePhoto(id: string): Promise<void>;
}

export interface FileApi {
  /** `null` kalau filenya sudah sampai di penyimpanan. */
  requestUpload(id: string, size: number): Promise<string | null>;
  requestDownload(id: string): Promise<string>;
}

interface Transfer {
  /** Dalam persen. */
  progress: number;
  done: Promise<unknown>;
  cancel: () => void;
}

/** Yang lebih besar dari ini punya antrean sendiri, supaya foto tidak menunggu video selesai. */
const BIG_FILE = 5 * 1024 * 1024;

function createLanes(small: number, big: number) {
  const lanes = { small: createLimiter(small), big: createLimiter(big) };
  return (size: number) => (size > BIG_FILE ? lanes.big : lanes.small);
}

/** Unggahan dan unduhan yang sedang berjalan. Satu file hanya dipindahkan sekali. */
export function createTransfers(api: FileApi, transport: FileTransport) {
  const running = new Map<string, Transfer>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const uploads = createLanes(3, 1);
  const downloads = createLanes(4, 2);

  function start<T>(
    name: string,
    limit: ReturnType<typeof createLimiter>,
    run: (options: TransferOptions) => Promise<T>,
  ): Promise<T> {
    const known = running.get(name);
    // File yang sama tidak pernah diunggah dan diunduh bersamaan, jadi hasilnya pasti sejenis.
    if (known) return known.done as Promise<T>;

    const controller = new AbortController();
    const { signal } = controller;
    const cancel = () => controller.abort();
    // Yang masih menunggu giliran atau jawaban server juga langsung berhenti.
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("Dibatalkan")));
    });
    const work = limit(async () => {
      signal.throwIfAborted();
      let timer = setTimeout(cancel, STALLED_MS);
      try {
        return await run({
          signal,
          onProgress(fraction) {
            if (signal.aborted) return;
            clearTimeout(timer);
            timer = setTimeout(cancel, STALLED_MS);
            // Bagian terakhir masih di jalan sampai server menjawab, jadi belum boleh 100.
            const progress = Math.min(99, Math.floor(fraction * 100));
            const current = running.get(name);
            if (!current || current.progress === progress) return;
            current.progress = progress;
            notify();
          },
        });
      } finally {
        clearTimeout(timer);
      }
    });
    const done = Promise.race([work, cancelled]).finally(() => {
      running.delete(name);
      notify();
    });
    running.set(name, { progress: 0, cancel, done });
    notify();
    return done;
  }

  return {
    /** Hasilnya sidik jari isi yang terkunci, atau kosong kalau tidak dikunci. */
    upload: (file: TransferFile) =>
      start(transferName(file), uploads(file.size), async (options) => {
        const size = file.secret ? sealedSize(file.size) : file.size;
        // Ditanyakan lebih dulu, supaya tidak percuma mengunci file besar selama offline.
        const url = await api.requestUpload(file.id, size);
        options.signal.throwIfAborted();
        return transport.upload(file, url, options);
      }),

    download: (file: TransferFile) =>
      start(transferName(file), downloads(file.size), async (options) => {
        const url = await api.requestDownload(file.id);
        options.signal.throwIfAborted();
        await transport.download(file, url, options);
      }),

    /** `name` dari `transferName`. Untuk file di dalam pesan, sama dengan ID-nya. */
    cancel: (name: string) => running.get(name)?.cancel(),

    cancelAll() {
      for (const { cancel } of running.values()) cancel();
    },

    /** Dalam persen, atau `undefined` kalau tidak sedang berjalan. */
    progressOf: (name: string) => running.get(name)?.progress,

    /** Dipanggil setiap ada kemajuan. Hasilnya fungsi untuk berhenti. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type Transfers = ReturnType<typeof createTransfers>;
