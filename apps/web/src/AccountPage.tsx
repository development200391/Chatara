import { activityHint, type ChatClient } from "@chatara/client-core";
import { useActivitySetting, useSubmit } from "@chatara/client-core/react";
import { formatPhone, type User } from "@chatara/shared";
import { useState } from "react";
import { api } from "./api.ts";
import { DeleteAccountPage } from "./DeleteAccountPage.tsx";
import { DevicesPage } from "./DevicesPage.tsx";
import { LegalLinks } from "./LegalLinks.tsx";
import { PhotoSetting } from "./PhotoSetting.tsx";
import { ProfilePage } from "./ProfilePage.tsx";
import type { Push } from "./push.ts";
import { RecoveryPage } from "./RecoveryPage.tsx";
import { paths } from "./route.ts";
import { countUnsent } from "./store.ts";

interface AccountPageProps {
  user: User;
  client: ChatClient;
  push: Push;
  onChange: (user: User) => void;
  onLogout: () => void;
}

export function AccountPage({ user, client, push, onChange, onLogout }: AccountPageProps) {
  const [page, setPage] = useState<"account" | "profile" | "devices" | "recovery" | "delete">(
    "account",
  );
  const { busy, error, submit } = useSubmit();

  if (page === "devices") return <DevicesPage onBack={() => setPage("account")} />;
  if (page === "recovery") {
    return <RecoveryPage keyring={client.keyring} onBack={() => setPage("account")} />;
  }
  if (page === "delete") {
    return (
      <DeleteAccountPage
        phone={user.phone}
        onDeleted={onLogout}
        onBack={() => setPage("account")}
      />
    );
  }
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
      <PhotoSetting
        name={user.name ?? ""}
        photo={user.avatarKey}
        client={client}
        onChange={async (avatarKey) => onChange(await api.updateProfile({ avatarKey }))}
      />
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
        onClick={() => setPage("recovery")}
        disabled={busy}
      >
        Kode pemulihan
      </button>
      <PushSetting {...push} />
      <ActivitySetting />
      <button
        type="button"
        className="button button-quiet"
        onClick={() => submit(handleLogout)}
        disabled={busy}
      >
        Keluar
      </button>
      <button
        type="button"
        className="button button-quiet"
        onClick={() => setPage("delete")}
        disabled={busy}
      >
        Hapus akun
      </button>
      <p className="legal">
        Baca <LegalLinks />.
      </p>
    </>
  );
}

function ActivitySetting() {
  const { isShown, busy, error, toggle } = useActivitySetting(api);
  if (isShown === undefined) return null;
  return (
    <>
      <button type="button" className="button button-quiet" onClick={toggle} disabled={busy}>
        {isShown ? "Sembunyikan status online" : "Perlihatkan status online"}
      </button>
      {error ? (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="hint">{activityHint(isShown)}</p>
      )}
    </>
  );
}

function PushSetting({ status, busy, error, enable, disable }: Push) {
  if (!status || status === "unavailable") return null;
  if (status === "blocked" || status === "install") {
    return (
      <p className="hint">
        {status === "blocked"
          ? "Notifikasi diblokir. Izinkan lewat pengaturan situs di browsermu."
          : "Untuk notifikasi, ketuk tombol Bagikan, lalu pilih Tambah ke Layar Utama."}
      </p>
    );
  }
  return (
    <>
      <button
        type="button"
        className="button button-quiet"
        onClick={status === "on" ? disable : enable}
        disabled={busy}
      >
        {status === "on" ? "Matikan notifikasi" : "Nyalakan notifikasi"}
      </button>
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
