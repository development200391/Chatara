import { type ChatClient, createId, type LocalStore } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { TITLE_MAX, type User } from "@chatara/shared";
import { type SubmitEvent, useState } from "react";
import { api } from "./api.ts";
import { Field, focusOnMount } from "./Field.tsx";
import { PeoplePicker, useChatPeople, withCount } from "./PeoplePicker.tsx";
import { paths, replaceWith } from "./route.ts";

interface NewGroupPageProps {
  client: ChatClient;
  store: LocalStore;
  user: User;
}

export function NewGroupPage({ client, store, user }: NewGroupPageProps) {
  // Tetap sama walau dikirim ulang, supaya grupnya tidak dobel.
  const [id] = useState(createId);
  const [title, setTitle] = useState("");
  const people = useChatPeople(store, user);
  const { busy, error, setError, submit } = useSubmit();

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError("Judul grupnya belum diisi.");
      return;
    }
    if (people.selected.size === 0) {
      setError("Pilih minimal satu orang.");
      return;
    }
    submit(async () => {
      await client.addConversation(
        await api.createGroup({ id, title, memberIds: [...people.selected] }),
      );
      replaceWith(paths.chat(id));
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <a className="link back" href={paths.new}>
        Kembali
      </a>
      <h1>Grup baru</h1>
      <Field
        ref={focusOnMount}
        question="Apa judul grupnya?"
        autoComplete="off"
        maxLength={TITLE_MAX}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <PeoplePicker {...people} />
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Membuat grup" : `Buat grup${withCount(people.selected.size)}`}
      </button>
    </form>
  );
}
