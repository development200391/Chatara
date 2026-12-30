import { messageOf } from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";
import { ChatApp } from "./ChatApp.tsx";
import { LoginPage } from "./LoginPage.tsx";
import { Page } from "./Page.tsx";
import { ProfilePage } from "./ProfilePage.tsx";
import { unsubscribe } from "./push.ts";
import { paths, replaceWith } from "./route.ts";
import { StatusPage } from "./StatusPage.tsx";
import { savedUser } from "./savedUser.ts";
import { deleteStores } from "./store.ts";

export function App() {
  const [ready, setReady] = useState(false);
  const handleReady = useCallback(() => setReady(true), []);

  if (import.meta.env.DEV && !ready) {
    return (
      <Page>
        <StatusPage onReady={handleReady} />
      </Page>
    );
  }
  return <Session />;
}

function Session() {
  /** `undefined` selama masih dicek, `null` kalau belum login. */
  const [user, setUser] = useState<User | null | undefined>(savedUser.read);
  const [error, setError] = useState<string>();

  const signIn = useCallback((user: User) => {
    setUser(user);
    savedUser.write(user);
  }, []);

  const signOut = useCallback(() => {
    setUser(null);
    savedUser.remove();
    replaceWith(paths.list);
    deleteStores();
    unsubscribe().catch(() => {});
  }, []);

  const restore = useCallback(async () => {
    setError(undefined);
    try {
      const user = await api.restoreSession();
      if (user) signIn(user);
      else if (savedUser.read()) signOut();
      else setUser(null);
    } catch (reason) {
      // Sedang offline. Yang sudah pernah masuk tetap bisa membuka chatnya.
      if (!savedUser.read()) setError(messageOf(reason));
    }
  }, [signIn, signOut]);

  useEffect(() => {
    api.onSessionEnd(signOut);
    restore();
  }, [restore, signOut]);

  if (error) {
    return (
      <Page>
        <h1>Belum terhubung</h1>
        <p role="alert">{error}</p>
        <button type="button" className="button" onClick={restore}>
          Coba lagi
        </button>
      </Page>
    );
  }
  if (user === undefined) return <Page>{null}</Page>;
  if (user?.name) return <ChatApp user={user} onChange={signIn} onLogout={signOut} />;
  return (
    <Page>
      {user ? <ProfilePage user={user} onSaved={signIn} /> : <LoginPage onLogin={signIn} />}
    </Page>
  );
}
