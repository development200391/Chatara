import { useSubmit } from "@chatara/client-core/react";
import { ABOUT_MAX, NAME_MAX, type User } from "@chatara/shared";
import { type SubmitEvent, useState } from "react";
import { api } from "./api.ts";
import { Field, focusOnMount } from "./Field.tsx";

interface ProfilePageProps {
  user: User;
  onSaved: (user: User) => void;
  /** Tidak ada saat pertama kali masuk, karena namanya wajib diisi dulu. */
  onCancel?: () => void;
}

export function ProfilePage({ user, onSaved, onCancel }: ProfilePageProps) {
  const [name, setName] = useState(user.name ?? "");
  const [about, setAbout] = useState(user.about ?? "");
  const { busy, error, setError, submit } = useSubmit();

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Namanya belum diisi.");
      return;
    }
    submit(async () => onSaved(await api.updateProfile({ name, about: about.trim() || null })));
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <h1>{onCancel ? "Ubah profil" : "Kenalan dulu"}</h1>
      <Field
        ref={focusOnMount}
        question="Siapa namamu?"
        hint="Nama ini dilihat orang yang chat denganmu."
        error={error}
        autoComplete="name"
        maxLength={NAME_MAX}
        value={name}
        onChange={(event) => setName(event.target.value)}
        readOnly={busy}
      />
      <Field
        question="Mau tambah info singkat? Boleh dikosongkan."
        autoComplete="off"
        maxLength={ABOUT_MAX}
        value={about}
        onChange={(event) => setAbout(event.target.value)}
        readOnly={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Menyimpan" : "Simpan"}
      </button>
      {onCancel && (
        <button type="button" className="button button-quiet" onClick={onCancel} disabled={busy}>
          Batal
        </button>
      )}
    </form>
  );
}
