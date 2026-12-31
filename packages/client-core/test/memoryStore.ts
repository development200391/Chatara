import { isChangeKind, type Message } from "@chatara/shared";
import { unpackFile } from "../src/file.ts";
import { createLock } from "../src/keyring.ts";
import {
  acceptMembers,
  addNewerPage,
  addOlderPage,
  addReceipt,
  arrangeChats,
  type Change,
  countsAsUnread,
  erasedBy,
  isLocked,
  latestOf,
  readSeqOf,
  receiveMessage,
  replacedPhotos,
  startGroup,
  updateConversation,
  updateMember,
  withChanges,
} from "../src/rules.ts";
import type { LocalConversation, LocalMessage, LocalStore } from "../src/store.ts";

/** Penyimpanan tanpa database, untuk tes. */
export function memoryStore(ownId = "") {
  const conversations = new Map<string, LocalConversation>();
  const messages = new Map<string, LocalMessage>();
  const secrets = new Map<string, string>();

  const byId = (a: LocalMessage, b: LocalMessage) => a.id.localeCompare(b.id);
  const bySeq = (a: LocalMessage, b: LocalMessage) => (a.seq ?? 0) - (b.seq ?? 0);
  const list = (filter: (message: LocalMessage) => boolean) =>
    [...messages.values()].filter(filter).map((message) => ({ ...message }));
  /** Pesan yang tampil, dengan hasil edit dan hapusnya. */
  const shown = (filter: (message: LocalMessage) => boolean) =>
    withChanges(
      list((message) => !isChangeKind(message.kind) && filter(message)),
      list((message) => message.targetId !== null),
    );
  const sent = (conversationId: string) =>
    shown((m) => m.conversationId === conversationId && m.status === "sent").sort(bySeq);
  const unsent = (conversationId: string) =>
    shown((m) => m.conversationId === conversationId && m.status !== "sent").sort(byId);

  function save(change: Change | undefined) {
    if (!change) return false;
    for (const message of change.messages) messages.set(message.id, message);
    conversations.set(change.conversation.id, change.conversation);
    return true;
  }
  const existing = (received: Message[]) =>
    list((message) => received.some(({ id }) => id === message.id));

  /** Sama dengan `listMessages`, tetapi langsung, supaya mudah dibandingkan di tes. */
  function view(conversationId: string, limit = Number.POSITIVE_INFINITY) {
    const firstSeq = conversations.get(conversationId)?.firstSeq ?? 0;
    const known = sent(conversationId).filter((message) => (message.seq ?? 0) >= firstSeq);
    return [...known.slice(-limit), ...unsent(conversationId)];
  }

  const store: LocalStore = {
    keys: {
      exclusive: createLock(),
      read: async (name) => secrets.get(name),
      async write(entries) {
        for (const [name, value] of Object.entries(entries)) secrets.set(name, value);
      },
    },
    async saveConversations(all, notes = []) {
      return all.flatMap((conversation) => {
        const known = conversations.get(conversation.id);
        const change = updateConversation(known, conversation, notes, existing(notes));
        save(change);
        return replacedPhotos(known, change.conversation);
      });
    },
    async startGroup(group) {
      conversations.set(group.id, startGroup(conversations.get(group.id), group));
    },
    async acceptMembers(id, ids) {
      const known = conversations.get(id);
      if (known) conversations.set(id, acceptMembers(known, ids));
    },
    async saveUser(user) {
      return [...conversations.values()].flatMap((known) => {
        const next = updateMember(known, user);
        if (!next) return [];
        conversations.set(known.id, next);
        return replacedPhotos(known, next);
      });
    },
    async saveReceipts(receipts) {
      for (const receipt of receipts) {
        const next = addReceipt(conversations.get(receipt.conversationId), receipt);
        if (next) conversations.set(next.id, next);
      }
    },
    async getConversation(id) {
      const known = conversations.get(id);
      return known && { ...known };
    },
    async receive(message: Message) {
      const known = conversations.get(message.conversationId);
      return save(receiveMessage(known, message, existing([message])));
    },
    async saveNewer(conversationId, page) {
      save(addNewerPage(conversations.get(conversationId), page, existing(page.messages)));
    },
    async saveOlder(conversationId, page) {
      save(addOlderPage(conversations.get(conversationId), page, existing(page.messages)));
    },
    async erase(deletes) {
      const erased = list(erasedBy(deletes));
      for (const message of erased) messages.set(message.id, { ...message, payload: "" });
      return erased.flatMap((message) => unpackFile(message)?.id ?? []);
    },
    async listLocked() {
      return list(isLocked);
    },
    async unlock(opened) {
      for (const { id, enc, payload } of opened) {
        const known = messages.get(id);
        if (known && isLocked(known)) messages.set(id, { ...known, enc, payload });
      }
    },
    async addPending(message) {
      if (messages.has(message.id)) throw new Error("ID sudah ada");
      messages.set(message.id, { ...message });
    },
    async listOutbox() {
      return list(({ status }) => status === "uploading" || status === "pending").sort(byId);
    },
    async setStatus(id, status, payload) {
      const message = messages.get(id);
      if (!message || message.status === "sent") return;
      messages.set(id, { ...message, status, payload: payload ?? message.payload });
    },
    async removeUnsent(id) {
      const status = messages.get(id)?.status;
      return (status === "uploading" || status === "failed") && messages.delete(id);
    },
    async countUnsent() {
      return list((message) => message.status !== "sent").length;
    },
    async listChats() {
      return arrangeChats(
        [...conversations.values()].map((conversation) => ({
          conversation: { ...conversation },
          last: latestOf(sent(conversation.id).at(-1), unsent(conversation.id).at(-1)),
          unread: sent(conversation.id).filter(
            (message) =>
              (message.seq ?? 0) > readSeqOf(conversation, ownId) && countsAsUnread(message, ownId),
          ).length,
        })),
      );
    },
    async listMessages(conversationId, limit) {
      return view(conversationId, limit);
    },
    async findMessages(ids) {
      return shown(({ id }) => ids.includes(id));
    },
    close() {},
  };
  return { ...store, view };
}
