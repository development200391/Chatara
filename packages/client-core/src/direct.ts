import type { Person } from "@chatara/shared";
import type { Api } from "./api.ts";
import type { ChatClient } from "./client.ts";
import { partnerOf } from "./labels.ts";
import { memberOf } from "./receipts.ts";
import type { LocalStore } from "./store.ts";

/** Orangnya kalau sudah diketahui, atau nomornya. */
export type DirectTarget = Pick<Person, "id"> | { phone: string };

interface DirectOptions {
  api: Pick<Api, "findUser" | "openChat">;
  client: Pick<ChatClient, "addConversation">;
  store: Pick<LocalStore, "listChats">;
  ownId: string;
  to: DirectTarget;
}

/** Id chat 1-on-1 dengan orang ini. Yang sudah ada di perangkat bisa dibuka saat offline. */
export async function openDirect({ api, client, store, ownId, to }: DirectOptions) {
  const isWanted = (partner: Person) =>
    "id" in to ? partner.id === to.id : partner.phone === to.phone;
  const known = (await store.listChats()).find(({ conversation }) => {
    const partner = partnerOf(conversation, ownId);
    return partner && isWanted(partner);
  });
  if (known) return known.conversation.id;

  const partnerId = "id" in to ? to.id : (await api.findUser(to.phone)).id;
  const conversation = await api.openChat(partnerId);
  if (conversation.type !== "direct" || !memberOf(conversation, partnerId)) {
    throw new Error("Server membuka chat dengan orang lain");
  }
  await client.addConversation(conversation);
  return conversation.id;
}
