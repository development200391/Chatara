import { useSubmit } from "@chatara/client-core/react";
import { ABOUT_MAX, NAME_MAX, type User } from "@chatara/shared";
import { useState } from "react";
import { api } from "./api.ts";
import { Button } from "./ui/Button.tsx";
import { Field } from "./ui/Field.tsx";

interface ProfileFormProps {
  user: User;
  onSaved: (user: User) => void;
}

export function ProfileForm({ user, onSaved }: ProfileFormProps) {
  const [name, setName] = useState(user.name ?? "");
  const [about, setAbout] = useState(user.about ?? "");
  const { busy, error, setError, submit } = useSubmit();

  function save() {
    if (!name.trim()) {
      setError("Namanya belum diisi.");
      return;
    }
    submit(async () => onSaved(await api.updateProfile({ name, about: about.trim() || null })));
  }

  return (
    <>
      <Field
        question="Siapa namamu?"
        hint="Nama ini dilihat orang yang chat denganmu."
        error={error}
        autoFocus
        autoComplete="name"
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={NAME_MAX}
        value={name}
        onChangeText={setName}
      />
      <Field
        question="Mau tambah info singkat? Boleh dikosongkan."
        autoComplete="off"
        maxLength={ABOUT_MAX}
        value={about}
        onChangeText={setAbout}
        onSubmitEditing={save}
      />
      <Button title={busy ? "Menyimpan" : "Simpan"} onPress={save} disabled={busy} />
    </>
  );
}
