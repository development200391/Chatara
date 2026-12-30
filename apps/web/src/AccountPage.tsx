import { useSubmit } from "@chatara/client-core/react";
import { formatPhone, type User } from "@chatara/shared";
import { useState } from "react";
import { api } from "./api.ts";
import { DevicesPage } from "./DevicesPage.tsx";
import { ProfilePage } from "./ProfilePage.tsx";
import { paths } from "./route.ts";
import { countUnsent } from "./store.ts";

interface AccountPageProps {
  user: User;
  onChange: (user: User) => void;
  onLogout: () => void;
}

export function AccountPage({ user, onChange, onLogout }: AccountPageProps) {
  const [page, setPage] = useState<"account" | "profile" | "devices">("account");
  const { busy, error, submit } = useSubmit();

  if (page === "devices") return <DevicesPage onBack={() => setPage("account")} />;
  if (page === "profile") {
    return (
      <ProfilePage
        user={user}
        onSaved={(saved) => {
          onChange(saved);
          setPage("account");
        }}
        onCancel={() => setPage("account")}
      />
    );
  }

  async function handleLogout() {
    const unsent = await countUnsent(user.id);
    const warning = `${unsent} pesan belum terkirim dan akan hilang. Tetap keluar?`;
    if (unsent > 0 && !confirm(warning)) return;
    await api.logout();
    onLogout();
  }

  return (
    <>
      <a className="link back" href={paths.list}>
        Kembali ke chat
      </a>
      <h1>{user.name}</h1>
      <div className="row">
        <p className="bubble bubble-answer">
          {formatPhone(user.phone)}
          {user.about && <span className="help">{user.about}</span>}
        </p>
      </div>
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="button" onClick={() => setPage("profile")} disabled={busy}>
        Ubah profil
      </button>
      <button
        type="button"
        className="button button-quiet"
        onClick={() => setPage("devices")}
        disabled={busy}
      >
        Perangkat yang masuk
      </button>
      <button
        type="button"
        className="button button-quiet"
        onClick={() => submit(handleLogout)}
        disabled={busy}
      >
        Keluar
      </button>
    </>
  );
}
