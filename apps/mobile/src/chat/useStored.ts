import { createWorker } from "@chatara/client-core";
import { useEffect, useState } from "react";
import type { SqliteStore } from "./store.ts";

export const listChats = (store: SqliteStore) => store.listChats();

/**
 * Hasil `query` dari penyimpanan, diperbarui setiap ada perubahan. `undefined` selama belum
 * dibaca. `query` harus tetap sama di antara render, jadi bungkus dengan `useCallback`.
 */
export function useStored<Result>(
  store: SqliteStore | undefined,
  query: (store: SqliteStore) => Promise<Result>,
): Result | undefined {
  const [result, setResult] = useState<Result>();

  useEffect(() => {
    if (!store) return;
    let active = true;
    // Banyak perubahan beruntun cukup dibaca sekali.
    const reader = createWorker(async () => {
      const next = await query(store);
      if (active) setResult(next);
    });
    reader.run();
    const unsubscribe = store.subscribe(reader.run);
    return () => {
      active = false;
      reader.stop();
      unsubscribe();
    };
  }, [store, query]);

  return result;
}
