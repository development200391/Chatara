import { messageOf } from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";
import { ChatApp } from "./ChatApp.tsx";
import { LoginPage } from "./LoginPage.tsx";
import { Page } from "./Page.tsx";
import { ProfilePage } from "./ProfilePage.tsx";
import { paths, replaceWith } from "./route.ts";
import { StatusPage } from "./StatusPage.tsx";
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
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState<string>();

  const restore = useCallback(() => {
    setError(undefined);
    api.restoreSession().then(setUser, (reason) => setError(messageOf(reason)));
  }, []);

  const signOut = useCallback(() => {
    setUser(null);
    replaceWith(paths.list);
    deleteStores();
  }, []);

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
  if (user?.name) return <ChatApp user={user} onChange={setUser} onLogout={signOut} />;
  return (
    <Page>
      {user ? <ProfilePage user={user} onSaved={setUser} /> : <LoginPage onLogin={setUser} />}
    </Page>
  );
}
