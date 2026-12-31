import { z } from "zod";
import type { Cipher } from "./cipher.ts";
import { memberOf } from "./receipts.ts";
import { isOpened } from "./rules.ts";
import type { ChatStore } from "./store.ts";
import { hasOldKey } from "./trust.ts";

/** Bentuk sinyal di jalan. Nomornya terbuka, tetapi dicocokkan lagi dengan yang ada di dalam. */
const sealedSchema = z.object({ number: z.number().int().positive(), payload: z.string().min(1) });

/** Satu panggilan, dan percakapan tempatnya berlangsung. */
interface CallPlace {
  id: string;
  conversationId: string;
}

interface SignalsOptions {
  userId: string;
  store: Pick<ChatStore, "getConversation">;
  cipher: Cipher;
}

/**
 * Sinyal panggilan dikunci dengan kunci percakapannya, sama seperti pesan. Di dalamnya ada sidik
 * jari untuk suara dan gambarnya, jadi server tidak bisa menyelipkan diri di tengah panggilan.
 */
export function createSignals({ userId, store, cipher }: SignalsOptions) {
  const toMessage = (
    { id, conversationId }: CallPlace,
    { senderId, number, payload }: { senderId: string; number: number; payload: string },
  ) => ({
    id: String(number),
    conversationId,
    senderId,
    kind: "signal" as const,
    targetId: id,
    enc: 1,
    payload,
    createdAt: "",
  });

  /** Diri sendiri dan lawan bicara. Kosong kalau ini bukan chat berdua. */
  async function findMemberIds(conversationId: string) {
    const conversation = await store.getConversation(conversationId);
    if (conversation?.type !== "direct" || !memberOf(conversation, userId)) return [];
    return conversation.members.map(({ id }) => id);
  }

  return {
    /** `number` naik terus selama satu panggilan. */
    async seal(call: CallPlace, number: number, content: object): Promise<string> {
      const { conversationId } = call;
      // Lawan bicaranya bisa baru menambah perangkat, dan server tidak memeriksanya di sini.
      if (number === 1) cipher.forgetRoster(conversationId);
      const message = toMessage(call, {
        senderId: userId,
        number,
        payload: JSON.stringify(content),
      });
      const memberIds = await findMemberIds(conversationId);
      if (memberIds.length === 0) throw new Error("Panggilan hanya untuk chat berdua");
      const { payload } = await cipher.seal(message, memberIds);
      return JSON.stringify({ number, payload });
    },

    /** `undefined` kalau tidak benar-benar dari lawan bicaranya, atau belum bisa dibuka. */
    async open(call: CallPlace, data: string) {
      const sealed = readJson(data);
      const senderId = (await findMemberIds(call.conversationId)).find((id) => id !== userId);
      if (!sealed || !senderId) return undefined;
      const [opened] = await cipher.open([toMessage(call, { ...sealed, senderId })]);
      if (!opened || !isOpened(opened) || hasOldKey(opened)) return undefined;
      return { number: sealed.number, content: JSON.parse(opened.payload) as unknown };
    },
  };
}

function readJson(data: string) {
  try {
    return sealedSchema.safeParse(JSON.parse(data)).data;
  } catch {
    return undefined;
  }
}

export type Signals = ReturnType<typeof createSignals>;
