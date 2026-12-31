import { deletionNotes, isOwnPhone } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { type SubmitEvent, useState } from "react";
import { api } from "./api.ts";
import { Field, focusOnMount } from "./Field.tsx";

interface DeleteAccountPageProps {
  phone: string;
  onDeleted: () => void;
  onBack: () => void;
}

export function DeleteAccountPage({ phone, onDeleted, onBack }: DeleteAccountPageProps) {
  const [value, setValue] = useState("");
  const { busy, error, setError, submit } = useSubmit();

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!isOwnPhone(value, phone)) {
      setError("Nomornya tidak sama dengan nomor akun ini.");
      return;
    }
    submit(async () => {
      await api.deleteAccount();
      onDeleted();
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <h1 ref={focusOnMount} tabIndex={-1}>
        Hapus akun
      </h1>
      <p>Setelah dihapus, akunmu tidak bisa dikembalikan.</p>
      <ul>
        {deletionNotes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      <Field
        question="Tulis nomor HP-mu untuk melanjutkan."
        error={error}
        type="tel"
        autoComplete="off"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        readOnly={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Menghapus" : "Hapus akun selamanya"}
      </button>
      <button type="button" className="button button-quiet" onClick={onBack} disabled={busy}>
        Batal
      </button>
    </form>
  );
}
