import { callRecordSchema, type Message, type PushNotice, pushTargetSchema } from "@chatara/shared";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { isUsable } from "../auth/sessions.ts";
import type { Call } from "../calls/calls.ts";
import type { Database } from "../db/client.ts";
import { conversations, devices, users } from "../db/schema.ts";
import type { PushSenders } from "./send.ts";

interface NotifierOptions {
  db: Database;
  senders: PushSenders;
  log: FastifyBaseLogger;
}

/** Perangkat ini tidak perlu dikirimi notifikasi, contohnya karena sedang membuka Chatara. */
type IsSkipped = (deviceId: string) => Promise<boolean>;

/** `undefined` kalau pesannya tidak perlu notifikasi. */
function callNoticeOf({ payload }: Message): PushNotice["call"] {
  const { id, kind, outcome } = callRecordSchema.parse(JSON.parse(payload));
  if (outcome === "answered") return undefined;
  return { id, kind, state: outcome === "declined" ? "over" : "missed" };
}

export function createNotifier({ db, senders, log }: NotifierOptions) {
  async function send(
    recipientIds: string[],
    { conversationId, senderId }: Pick<Message, "conversationId" | "senderId">,
    call: PushNotice["call"],
    isSkipped: IsSkipped,
  ) {
    const [source] = await db
      .select({ title: conversations.title, name: users.name, phone: users.phone })
      .from(conversations)
      .innerJoin(users, eq(users.id, senderId))
      .where(eq(conversations.id, conversationId));
    const targets = await db
      .select({ id: devices.id, pushToken: devices.pushToken })
      .from(devices)
      .where(and(inArray(devices.userId, recipientIds), isNotNull(devices.pushToken), isUsable()));

    // Judul grup, atau nama pengirim di chat 1-on-1.
    const title = source?.title ?? source?.name ?? source?.phone ?? "Chatara";
    const notice = { conversationId, title, ...(call && { call }) };
    await Promise.all(
      targets.map(async ({ id, pushToken }) => {
        try {
          if (!pushToken || (await isSkipped(id))) return;
          const target = pushTargetSchema.parse(JSON.parse(pushToken));
          const result = await (target.type === "web"
            ? senders.web?.send(target, notice)
            : senders.android?.(target, notice));
          if (result !== "gone") return;
          // Dicocokkan lagi, karena perangkatnya bisa saja baru berlangganan ulang.
          await db
            .update(devices)
            .set({ pushToken: null })
            .where(and(eq(devices.id, id), eq(devices.pushToken, pushToken)));
        } catch (error) {
          // Alamat langganan tidak ikut dicatat, karena siapa pun yang tahu bisa mengirim ke sana.
          const { name, message, statusCode } = error as Error & { statusCode?: number };
          log.warn({ deviceId: id, name, statusCode }, `Notifikasi gagal dikirim: ${message}`);
        }
      }),
    );
  }

  return {
    /** Pesan baru, ke perangkat anggota lain yang tidak sedang membuka Chatara. */
    async message(message: Message, memberIds: string[], isSkipped: IsSkipped) {
      const isCall = message.kind === "call";
      const call = isCall ? callNoticeOf(message) : undefined;
      if (isCall && !call) return;
      const recipientIds = memberIds.filter((id) => id !== message.senderId);
      // Dering harus berhenti di semua perangkat, juga yang sedang dibuka.
      const skip = call?.state === "over" ? async () => false : isSkipped;
      await send(recipientIds, message, call, skip);
    },

    /** Panggilan masuk mulai berdering, atau berhenti karena diangkat di perangkat lain. */
    call(
      { id, conversationId, kind, callerId, calleeId }: Call,
      state: "ringing" | "over",
      isSkipped: IsSkipped,
    ) {
      const source = { conversationId, senderId: callerId };
      return send([calleeId], source, { id, kind, state }, isSkipped);
    },
  };
}

export type Notifier = ReturnType<typeof createNotifier>;
