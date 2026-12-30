const FIRST_DELAY = 1000;
const MAX_DELAY = 30_000;

/**
 * Menjalankan satu tugas tanpa pernah tumpang tindih. Dipanggil saat masih berjalan berarti
 * diulang sekali lagi setelahnya. Kalau gagal, dicoba lagi dengan jeda yang makin panjang.
 */
export function createWorker(task: () => Promise<void>) {
  let running = false;
  let again = false;
  let stopped = false;
  let delay = FIRST_DELAY;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function run() {
    again = true;
    if (running || stopped) return;
    clearTimeout(timer);
    running = true;
    try {
      while (again && !stopped) {
        again = false;
        await task();
      }
      delay = FIRST_DELAY;
    } catch {
      if (!stopped) timer = setTimeout(run, delay);
      delay = Math.min(delay * 2, MAX_DELAY);
    } finally {
      running = false;
    }
  }

  return {
    run,
    /** Untuk saat sambungan pulih: langsung dicoba, tidak menunggu jeda. */
    runNow() {
      delay = FIRST_DELAY;
      return run();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
