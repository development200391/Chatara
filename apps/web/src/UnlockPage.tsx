import type { Keyring } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { type SubmitEvent, useState } from "react";
import { api } from "./api.ts";
import { Field, focusOnMount } from "./Field.tsx";

interface UnlockPageProps {
  keyring: Keyring;
  onLogout: () => void;
}

/** Untuk perangkat baru yang belum mendapat kunci akunnya. */
export function UnlockPage({ keyring, onLogout }: UnlockPageProps) {
  const [code, setCode] = useState("");
  const [isResetting, setIsResetting] = useState(false);
  const { busy, error, setError, submit } = useSubmit();

  if (isResetting) {
    return (
      <>
        <h1 ref={focusOnMount} tabIndex={-1}>
          Mulai dari awal?
        </h1>
        <p>
          Chat lama tidak akan bisa dibuka lagi, dan perangkat lain dikeluarkan dari akunmu. Teman
          chatmu akan melihat bahwa kode keamananmu berubah.
        </p>
        {error && (
          <p className="hint is-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="button"
          onClick={() => submit(keyring.reset)}
          disabled={busy}
        >
          {busy ? "Memproses" : "Mulai dari awal"}
        </button>
        <button
          type="button"
          className="button button-quiet"
          onClick={() => {
            setError(undefined);
            setIsResetting(false);
          }}
          disabled={busy}
        >
          Kembali
        </button>
      </>
    );
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (code.trim()) submit(() => keyring.restore(code));
    else setError("Kodenya belum diisi.");
  }

  async function logout() {
    await api.logout();
    onLogout();
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <h1>Buka riwayat chatmu</h1>
      <p>Chatmu terkunci, dan perangkat ini belum punya kuncinya.</p>
      <Field
        ref={focusOnMount}
        question="Apa kode pemulihanmu?"
        hint="32 huruf dan angka. Lihat di perangkat yang sudah masuk: Akun, lalu Kode pemulihan."
        error={error}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        value={code}
        onChange={(event) => setCode(event.target.value)}
        readOnly={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Membuka" : "Buka chat"}
      </button>
      <button
        type="button"
        className="button button-quiet"
        onClick={() => {
          setError(undefined);
          setIsResetting(true);
        }}
        disabled={busy}
      >
        Saya tidak punya kodenya
      </button>
      <button
        type="button"
        className="button button-quiet"
        onClick={() => submit(logout)}
        disabled={busy}
      >
        Keluar
      </button>
    </form>
  );
}
