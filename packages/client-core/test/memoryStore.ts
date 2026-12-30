import type { Message, MessagePage } from "@chatara/shared";
import type { ChatStore, LocalConversation, LocalMessage } from "../src/store.ts";

/** Tiruan `apps/web/src/store.ts`, tanpa IndexedDB. */
export function memoryStore() {
  const conversations = new Map<string, LocalConversation>();
  const messages = new Map<string, LocalMessage>();

  const byId = (a: LocalMessage, b: LocalMessage) => a.id.localeCompare(b.id);
  const put = (list: Message[]) => {
    for (const message of list) messages.set(message.id, { ...message, status: "sent" });
  };

  const store = {
    async saveConversations(list) {
      for (const conversation of list) {
        const known = conversations.get(conversation.id);
        conversations.set(conversation.id, {
          hasOlder: false,
          ...(conversation.lastSeq === 0 && { syncedSeq: 0 }),
          ...known,
          ...conversation,
          lastSeq: Math.max(conversation.lastSeq, known?.lastSeq ?? 0),
        });
      }
    },

    async getConversation(id) {
      const known = conversations.get(id);
      return known && { ...known };
    },

    async receive(message) {
      const known = conversations.get(message.conversationId);
      if (known?.syncedSeq === undefined || message.seq > known.syncedSeq + 1) return false;
      put([message]);
      conversations.set(known.id, {
        ...known,
        firstSeq: known.firstSeq ?? message.seq,
        syncedSeq: Math.max(known.syncedSeq, message.seq),
        lastSeq: Math.max(known.lastSeq, message.seq),
      });
      return true;
    },

    async saveNewer(conversationId: string, page: MessagePage) {
      const known = conversations.get(conversationId);
      if (!known) throw new Error("Percakapan belum dikenal");
      const first = page.messages[0]?.seq;
      const last = page.messages.at(-1)?.seq ?? 0;
      if (known.syncedSeq !== undefined && first !== undefined && first > known.syncedSeq + 1) {
        throw new Error("Ada pesan yang terlewat");
      }
      put(page.messages);
      conversations.set(conversationId, {
        ...known,
        firstSeq: known.firstSeq ?? first,
        syncedSeq: Math.max(known.syncedSeq ?? 0, last),
        lastSeq: Math.max(known.lastSeq, last),
        hasOlder: known.syncedSeq === undefined ? page.hasMore : known.hasOlder,
      });
    },

    async saveOlder(conversationId, page) {
      const known = conversations.get(conversationId);
      const first = page.messages[0]?.seq ?? 0;
      if (known?.firstSeq === undefined || first >= known.firstSeq) return;
      put(page.messages);
      conversations.set(conversationId, {
        ...known,
        hasOlder: page.hasMore,
        ...(first > 0 && { firstSeq: first }),
      });
    },

    async addPending(message) {
      if (messages.has(message.id)) throw new Error("ID sudah ada");
      messages.set(message.id, { ...message });
    },

    async listPending() {
      return [...messages.values()]
        .filter((message) => message.status === "pending")
        .sort(byId)
        .map((message) => ({ ...message }));
    },

    async setStatus(id, status) {
      const message = messages.get(id);
      if (message && message.status !== "sent") messages.set(id, { ...message, status });
    },
  } satisfies ChatStore;

  return {
    ...store,
    /** Seperti yang dilihat tampilan: yang sudah terkirim urut `seq`, lalu yang belum. */
    view(conversationId: string): LocalMessage[] {
      const firstSeq = conversations.get(conversationId)?.firstSeq ?? 0;
      const all = [...messages.values()].filter((m) => m.conversationId === conversationId);
      return [
        ...all
          .filter((m) => m.seq !== undefined && m.seq >= firstSeq)
          .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)),
        ...all.filter((m) => m.status !== "sent").sort(byId),
      ];
    },
  };
}
