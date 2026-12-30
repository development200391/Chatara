import type { User } from "@chatara/shared";
import { useCallback, useEffect, useState } from "react";
import logoDark from "../../../assets/logo/chatara-logo-dark.svg";
import logoLight from "../../../assets/logo/chatara-logo-light.svg";
import { messageOf, onSessionEnd, restoreSession } from "./api.ts";
import { HomePage } from "./HomePage.tsx";
import { LoginPage } from "./LoginPage.tsx";
import { ProfilePage } from "./ProfilePage.tsx";
import { StatusPage } from "./StatusPage.tsx";

export function App() {
  const [ready, setReady] = useState(false);
  const handleReady = useCallback(() => setReady(true), []);

  return (
    <main>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={logoDark} />
        <img className="logo" src={logoLight} alt="Chatara" width="1519" height="348" />
      </picture>
      {import.meta.env.DEV && !ready ? <StatusPage onReady={handleReady} /> : <Session />}
    </main>
  );
}

function Session() {
  /** `undefined` selama masih dicek, `null` kalau belum login. */
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState<string>();

  const restore = useCallback(() => {
    setError(undefined);
    restoreSession().then(setUser, (reason) => setError(messageOf(reason)));
  }, []);

  useEffect(() => {
    onSessionEnd(() => setUser(null));
    restore();
  }, [restore]);

  if (error) {
    return (
      <>
        <h1>Belum terhubung</h1>
        <p role="alert">{error}</p>
        <button type="button" className="button" onClick={restore}>
          Coba lagi
        </button>
      </>
    );
  }
  if (user === undefined) return null;
  if (user === null) return <LoginPage onLogin={setUser} />;
  if (user.name === null) return <ProfilePage user={user} onSaved={setUser} />;
  return <HomePage user={user} onChange={setUser} onLogout={() => setUser(null)} />;
}
