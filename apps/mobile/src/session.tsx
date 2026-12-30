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

interface SessionState {
  /** `undefined` selama masih dicek, `null` kalau belum login. */
  user: User | null | undefined;
  /** Yang baru saja keluar, supaya datanya di HP ini dihapus. */
  signedOutId?: string | undefined;
}

interface Session extends SessionState {
  setUser: (user: User) => void;
  signOut: () => void;
}

const SessionContext = createContext<Session | undefined>(undefined);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession dipakai di luar SessionProvider");
  return session;
}

// Kalau gagal disimpan, aplikasi tetap jalan. Hanya tidak bisa dibuka saat offline.
const remember = (user: User | null) => savedUser.write(user).catch(() => {});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ user: undefined });

  const setUser = useCallback((user: User) => {
    setState({ user });
    remember(user);
  }, []);

  const signOut = useCallback(() => {
    setState(({ user, signedOutId }) => ({ user: null, signedOutId: user?.id ?? signedOutId }));
    remember(null);
  }, []);

  useEffect(() => {
    async function restore() {
      const saved = await savedUser.read();
      if (saved) setState({ user: saved });
      try {
        const user = await api.restoreSession();
        if (user) setUser(user);
        else signOut();
      } catch {
        // Sedang offline. Yang sudah pernah masuk tetap bisa membuka aplikasinya.
        if (!saved) setState({ user: null });
      }
    }
    api.onSessionEnd(signOut);
    restore();
  }, [setUser, signOut]);

  const session = useMemo(() => ({ ...state, setUser, signOut }), [state, setUser, signOut]);
  return <SessionContext value={session}>{children}</SessionContext>;
}
