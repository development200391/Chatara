import type { ChatClient } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { normalizePhone } from "@chatara/shared";
import { type SubmitEvent, useState } from "react";
import { api } from "./api.ts";
import { Field, focusOnMount } from "./Field.tsx";
import { paths, replaceWith } from "./route.ts";

export function NewChatPage({ client, ownPhone }: { client: ChatClient; ownPhone: string }) {
  const [value, setValue] = useState("");
  const { busy, error, setError, submit } = useSubmit();

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    const phone = normalizePhone(value);
    if (!phone) {
      setError("Nomornya belum benar. Contoh: 0812 3456 7890.");
      return;
    }
    if (phone === ownPhone) {
      setError("Itu nomormu sendiri.");
      return;
    }
    submit(async () => {
      const conversation = await api.openChat(phone);
      await client.addConversation(conversation);
      replaceWith(paths.chat(conversation.id));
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
    </form>
  );
}
