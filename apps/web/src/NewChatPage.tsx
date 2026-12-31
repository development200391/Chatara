import {
  type ChatClient,
  type LocalStore,
  openDirect,
  parseOtherPhone,
} from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import type { User } from "@chatara/shared";
import { type SubmitEvent, useState } from "react";
import { api } from "./api.ts";
import { Field, focusOnMount } from "./Field.tsx";
import { paths, replaceWith } from "./route.ts";

interface NewChatPageProps {
  client: ChatClient;
  store: LocalStore;
  user: User;
}

export function NewChatPage({ client, store, user }: NewChatPageProps) {
  const [value, setValue] = useState("");
  const { busy, error, submit } = useSubmit();

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    submit(async () => {
      const phone = parseOtherPhone(value, user.phone);
      const id = await openDirect({ api, client, store, ownId: user.id, to: { phone } });
      replaceWith(paths.chat(id));
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <a className="link back" href={paths.list}>
        Kembali ke chat
      </a>
      <h1>Chat baru</h1>
      <Field
        ref={focusOnMount}
        question="Mau chat dengan nomor berapa?"
        error={error}
        type="tel"
        autoComplete="off"
        placeholder="0812 3456 7890"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        readOnly={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Mencari" : "Mulai chat"}
      </button>
      <a className="button button-quiet" href={paths.newGroup}>
        Buat grup
      </a>
    </form>
  );
}
