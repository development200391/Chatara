import { createId } from "@chatara/client-core";
import { TITLE_MAX } from "@chatara/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { api } from "../api.ts";
import { showChat } from "../chat/showChat.ts";
import { PeoplePicker } from "../groups/PeoplePicker.tsx";
import { useGroup } from "../groups/useGroup.ts";
import { useSession } from "../session.tsx";
import { Field } from "../ui/Field.tsx";

export default function NewGroupScreen() {
  const { user } = useSession();
  const router = useRouter();
  // Tetap sama walau dikirim ulang, supaya grupnya tidak dobel.
  const [id] = useState(createId);
  const [title, setTitle] = useState("");
  const { change, busy, error, setError } = useGroup(id);

  function create(memberIds: string[]) {
    if (!title.trim()) {
      setError("Judul grupnya belum diisi.");
      return;
    }
    if (memberIds.length === 0) {
      setError("Pilih minimal satu orang.");
      return;
    }
    change(
      () => api.createGroup({ id, title, memberIds }),
      () => showChat(router, id),
    );
  }

  return (
    user && (
      <PeoplePicker
        user={user}
        submitTitle={busy ? "Membuat grup" : "Buat grup"}
        busy={busy}
        error={error}
        onSubmit={create}
      >
        <Field
          question="Apa judul grupnya?"
          autoComplete="off"
          maxLength={TITLE_MAX}
          value={title}
          onChangeText={setTitle}
        />
      </PeoplePicker>
    )
  );
}
