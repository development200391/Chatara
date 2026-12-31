import type { Member, Role, User } from "@chatara/shared";
import type { Api } from "./api.ts";
import type { ChatClient } from "./client.ts";
import type { ChatStore } from "./store.ts";

interface NewGroupOptions {
  api: Pick<Api, "createGroup">;
  client: Pick<ChatClient, "addConversation">;
  store: Pick<ChatStore, "startGroup">;
  /** Dibuat di sini. Kalau diulang dengan ID yang sama, grupnya tidak dobel. */
  id: string;
  title: string;
  user: User;
  others: User[];
}

const toMember = (user: User, role: Role): Member => ({
  ...user,
  role,
  deliveredSeq: 0,
  readSeq: 0,
});

/** Membuat grup. Pilihan pengguna dicatat dulu, jadi server tidak bisa diam-diam menambah orang. */
export async function createGroup({
  api,
  client,
  store,
  id,
  title,
  user,
  others,
}: NewGroupOptions) {
  await store.startGroup({
    id,
    type: "group",
    title,
    avatarKey: null,
    lastSeq: 0,
    joinedSeq: 0,
    members: [toMember(user, "admin"), ...others.map((other) => toMember(other, "member"))],
    isBlocked: false,
  });
  const conversation = await api.createGroup({
    id,
    title,
    memberIds: others.map((other) => other.id),
  });
  if (conversation.id !== id) throw new Error("Server membuat grup lain");
  await client.addConversation(conversation);
}
