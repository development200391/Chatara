import { type Health, healthSchema } from "@chatara/shared";
import { useEffect, useState } from "react";
import { API_URL } from "./config.ts";

const REFRESH_MS = 3000;

/** `undefined` selama pengecekan pertama, `null` kalau server tidak bisa dihubungi. */
export function useHealth() {
  const [health, setHealth] = useState<Health | null>();

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function check() {
      let next: Health | null = null;
      try {
        const response = await fetch(`${API_URL}/health`, { signal: controller.signal });
        next = healthSchema.parse(await response.json());
      } catch {
        // Server mati, atau jawabannya bukan dari server Chatara.
      }
      if (controller.signal.aborted) return;
      setHealth(next);
      timer = setTimeout(check, REFRESH_MS);
    }

    check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  return health;
}
