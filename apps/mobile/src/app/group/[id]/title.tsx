import { TITLE_MAX } from "@chatara/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { api } from "../../../api.ts";
import { useGroup } from "../../../groups/useGroup.ts";
import { Button } from "../../../ui/Button.tsx";
import { Field } from "../../../ui/Field.tsx";
import { Screen } from "../../../ui/Screen.tsx";

export default function GroupTitleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { group, change, busy, error, setError } = useGroup(id);
  /** Kosong selama belum diubah. */
  const [edited, setEdited] = useState<string>();
  const title = edited ?? group?.title ?? "";

  function save() {
    if (!title.trim()) {
      setError("Judul grupnya belum diisi.");
      return;
    }
    change(
      () => api.updateGroup(id, { title }),
      () => router.back(),
    );
  }

  return (
    <Screen>
      <Field
        question="Apa judul grupnya?"
        error={error}
        autoFocus
        autoComplete="off"
        maxLength={TITLE_MAX}
        value={title}
        onChangeText={setEdited}
        onSubmitEditing={save}
      />
      <Button title={busy ? "Menyimpan" : "Simpan"} onPress={save} disabled={busy} />
    </Screen>
  );
}
