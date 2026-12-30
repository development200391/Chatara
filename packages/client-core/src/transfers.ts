import { createLimiter } from "./limiter.ts";

/** Dianggap terputus kalau selama ini tidak ada kemajuan. */
const STALLED_MS = 60_000;

interface TransferOptions {
  signal: AbortSignal;
  /** Dari 0 sampai 1. */
  onProgress: (fraction: number) => void;
}

/** Memindahkan isi file antara perangkat ini dan penyimpanan file. Berbeda di web dan mobile. */
export interface FileTransport {
  /** Filenya sudah ada di perangkat, disimpan dengan ID ini. */
  upload(id: string, url: string, options: TransferOptions): Promise<void>;
  /** Selesai begitu filenya tersimpan di perangkat. */
  download(id: string, url: string, options: TransferOptions): Promise<void>;
  /** Menghapus file dari perangkat ini. */
  remove(id: string): Promise<void>;
}

export interface FileApi {
  /** `null` kalau filenya sudah sampai di penyimpanan. */
  requestUpload(id: string, size: number): Promise<string | null>;
  requestDownload(id: string): Promise<string>;
}

interface Transfer {
  /** Dalam persen. */
  progress: number;
  done: Promise<void>;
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

  function start(
    id: string,
    limit: ReturnType<typeof createLimiter>,
    run: (options: TransferOptions) => Promise<void>,
  ) {
    const known = running.get(id);
    if (known) return known.done;

    const controller = new AbortController();
    const { signal } = controller;
    const cancel = () => controller.abort();
    // Yang masih menunggu giliran atau jawaban server juga langsung berhenti.
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("Dibatalkan")));
    });
    const work = limit(async () => {
      if (signal.aborted) return;
      let timer = setTimeout(cancel, STALLED_MS);
      try {
        await run({
          signal,
          onProgress(fraction) {
            if (signal.aborted) return;
            clearTimeout(timer);
            timer = setTimeout(cancel, STALLED_MS);
            // Bagian terakhir masih di jalan sampai server menjawab, jadi belum boleh 100.
            const progress = Math.min(99, Math.floor(fraction * 100));
            const current = running.get(id);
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
      running.delete(id);
      notify();
    });
    running.set(id, { progress: 0, cancel, done });
    notify();
    return done;
  }

  return {
    upload: (id: string, size: number) =>
      start(id, uploads(size), async (options) => {
        const url = await api.requestUpload(id, size);
        if (url !== null && !options.signal.aborted) await transport.upload(id, url, options);
      }),

    download: (id: string, size: number) =>
      start(id, downloads(size), async (options) => {
        const url = await api.requestDownload(id);
        if (!options.signal.aborted) await transport.download(id, url, options);
      }),

    cancel: (id: string) => running.get(id)?.cancel(),

    cancelAll() {
      for (const { cancel } of running.values()) cancel();
    },

    /** Dalam persen, atau `undefined` kalau tidak sedang berjalan. */
    progressOf: (id: string) => running.get(id)?.progress,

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
