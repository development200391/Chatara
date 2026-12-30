import { useState } from "react";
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
