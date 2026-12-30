import type { LocalConversation } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import type { Conversation } from "@chatara/shared";
import { useCallback } from "react";
import { useChat } from "../chat/ChatProvider.tsx";
import type { SqliteStore } from "../chat/store.ts";
import { useStored } from "../chat/useStored.ts";

/** Grup dari penyimpanan di HP, dan cara mengubahnya di server. */
export function useGroup(id: string) {
  const chat = useChat();
  const read = useCallback((store: SqliteStore) => store.getConversation(id), [id]);
  const found: LocalConversation | undefined = useStored(chat?.store, read);
  const { submit, ...status } = useSubmit();

  const change = (request: () => Promise<Conversation>, onDone?: () => void) =>
    submit(async () => {
      await chat?.client.addConversation(await request());
      onDone?.();
    });

  return { group: found?.type === "group" ? found : undefined, change, submit, ...status };
}
