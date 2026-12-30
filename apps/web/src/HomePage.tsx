import { formatPhone, type User } from "@chatara/shared";
import { useState } from "react";
import { logout } from "./api.ts";
import { DevicesPage } from "./DevicesPage.tsx";
import { ProfilePage } from "./ProfilePage.tsx";
import { useSubmit } from "./useSubmit.ts";

interface HomePageProps {
  user: User;
  onChange: (user: User) => void;
  onLogout: () => void;
}

/** Sementara hanya berisi profil. Daftar chat menggantikannya nanti di Tahap 1. */
export function HomePage({ user, onChange, onLogout }: HomePageProps) {
  const [page, setPage] = useState<"home" | "profile" | "devices">("home");
  const { busy, error, submit } = useSubmit();

  if (page === "devices") return <DevicesPage onBack={() => setPage("home")} />;
  if (page === "profile") {
    return (
      <ProfilePage
        user={user}
        onSaved={(saved) => {
          onChange(saved);
          setPage("home");
        }}
        onCancel={() => setPage("home")}
      />
    );
  }

  return (
    <>
      <h1>Halo, {user.name}</h1>
      <div className="row">
        <p className="bubble bubble-ask">Kamu sudah masuk. Fitur chat sedang dibuat.</p>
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
        disabled={busy}
        onClick={() =>
          submit(async () => {
            await logout();
            onLogout();
          })
        }
      >
        Keluar
      </button>
    </>
  );
}
