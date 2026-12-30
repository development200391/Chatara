import type { User } from "@chatara/shared";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api } from "./api.ts";
import { savedUser } from "./storage.ts";

interface Session {
  /** `undefined` selama masih dicek, `null` kalau belum login. */
  user: User | null | undefined;
  setUser: (user: User | null) => void;
}

const SessionContext = createContext<Session | undefined>(undefined);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession dipakai di luar SessionProvider");
  return session;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setCurrent] = useState<User | null>();

  const setUser = useCallback((next: User | null) => {
    setCurrent(next);
    // Kalau gagal disimpan, aplikasi tetap jalan. Hanya tidak bisa dibuka saat offline.
    savedUser.write(next).catch(() => {});
  }, []);

  useEffect(() => {
    async function restore() {
      const saved = await savedUser.read();
      if (saved) setCurrent(saved);
      try {
        setUser(await api.restoreSession());
      } catch {
        // Sedang offline. Yang sudah pernah masuk tetap bisa membuka aplikasinya.
        if (!saved) setCurrent(null);
      }
    }
    api.onSessionEnd(() => setUser(null));
    restore();
  }, [setUser]);

  const session = useMemo(() => ({ user, setUser }), [user, setUser]);
  return <SessionContext value={session}>{children}</SessionContext>;
}
