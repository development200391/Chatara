import type { Api } from "./api.ts";
import type { ChatClient } from "./client.ts";
import { partnerOf } from "./labels.ts";
import { memberOf } from "./receipts.ts";
import type { LocalStore } from "./store.ts";

interface DirectOptions {
  api: Pick<Api, "findUser" | "openChat">;
  client: Pick<ChatClient, "addConversation">;
  store: Pick<LocalStore, "listChats">;
  ownId: string;
  phone: string;
  /** Pemilik nomor itu, kalau sudah diketahui. */
  userId?: string;
}

/** Id chat 1-on-1 dengan pemilik nomor. Yang sudah ada di perangkat bisa dibuka saat offline. */
export async function openDirect({ api, client, store, ownId, phone, userId }: DirectOptions) {
  const known = (await store.listChats()).find(
    ({ conversation }) =>
      conversation.type === "direct" && partnerOf(conversation, ownId)?.phone === phone,
  );
  if (known) return known.conversation.id;

  const partnerId = userId ?? (await api.findUser(phone)).id;
  const conversation = await api.openChat(partnerId);
  if (conversation.type !== "direct" || !memberOf(conversation, partnerId)) {
    throw new Error("Server membuka chat dengan orang lain");
  }
  await client.addConversation(conversation);
  return conversation.id;
}
