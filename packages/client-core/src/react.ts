import { useEffect, useState } from "react";
import { messageOf } from "./api.ts";

/** Menjalankan satu aksi ke server, lengkap dengan status sibuk dan pesan gagalnya. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, setError, submit };
}

/** Hitung mundur sampai `time` (dalam milidetik), untuk tombol yang belum boleh ditekan. */
export function useSecondsUntil(time: number) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= time) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [time]);

  return Math.max(0, Math.ceil((time - now) / 1000));
}
