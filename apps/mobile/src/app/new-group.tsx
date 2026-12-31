import { createGroup, createId } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { TITLE_MAX, type User } from "@chatara/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { api } from "../api.ts";
import { useChat } from "../chat/ChatProvider.tsx";
import { showChat } from "../chat/showChat.ts";
import { PeoplePicker } from "../groups/PeoplePicker.tsx";
import { useSession } from "../session.tsx";
import { Field } from "../ui/Field.tsx";

export default function NewGroupScreen() {
  const { user } = useSession();
  const router = useRouter();
  const chat = useChat();
  // Tetap sama walau dikirim ulang, supaya grupnya tidak dobel.
  const [id] = useState(createId);
  const [title, setTitle] = useState("");
  const { submit, busy, error, setError } = useSubmit();

  function create(others: User[]) {
    if (!user || !chat) return;
    if (!title.trim()) {
      setError("Judul grupnya belum diisi.");
      return;
    }
    if (others.length === 0) {
      setError("Pilih minimal satu orang.");
      return;
    }
    submit(async () => {
      await createGroup({ api, ...chat, id, title, user, others });
      showChat(router, id);
    });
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
