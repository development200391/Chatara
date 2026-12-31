import { describeError } from "./logging.ts";

/** Kesalahan biasanya datang bersamaan, jadi dikumpulkan dulu sebentar. */
const COLLECT_MS = 5000;
const QUIET_MS = 15 * 60 * 1000;
const TIMEOUT_MS = 10_000;

/**
 * Isinya lewat layanan orang lain, jadi hanya jenis dan tempat kesalahannya. Pesannya bisa saja
 * memuat data pengguna.
 */
function summaryOf(error: Error) {
  const { type, code, stack } = describeError(error);
  const place = stack.match(/src[\\/][\w\\/.-]+:\d+/)?.[0];
  return [code ? `${type} ${code}` : type, place].filter(Boolean).join(" di ");
}

/** Mengabari pengelola lewat POST ke `url`, paling sering sekali setiap 15 menit. */
export function createAlerts(url: string, onFailure: (error: unknown) => void) {
  const counts = new Map<string, number>();
  let isWaiting = false;

  function wait(ms: number) {
    isWaiting = true;
    setTimeout(flush, ms).unref();
  }

  function flush() {
    isWaiting = false;
    if (counts.size === 0) return;
    const lines = [...counts].map(([summary, count]) => `${count}x ${summary}`);
    counts.clear();
    wait(QUIET_MS);
    fetch(url, {
      method: "POST",
      body: ["Chatara: ada kesalahan di server.", ...lines].join("\n"),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
      .then(({ ok, status }) => {
        if (!ok) throw new Error(`Dijawab ${status}`);
      })
      .catch(onFailure);
  }

  return (error: Error) => {
    const summary = summaryOf(error);
    counts.set(summary, (counts.get(summary) ?? 0) + 1);
    if (!isWaiting) wait(COLLECT_MS);
  };
}
