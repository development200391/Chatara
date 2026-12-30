import { type Message, pushTargetSchema } from "@chatara/shared";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { isUsable } from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import { devices, users } from "../db/schema.ts";
import type { PushSenders } from "./send.ts";

interface NotifierOptions {
  db: Database;
  senders: PushSenders;
  log: FastifyBaseLogger;
}

/** Mengirim notifikasi pesan baru ke perangkat anggota lain yang tidak sedang membuka Chatara. */
export function createNotifier({ db, senders, log }: NotifierOptions) {
  return async function notify(
    { conversationId, senderId }: Message,
    memberIds: string[],
    isWatching: (deviceId: string) => Promise<boolean>,
  ) {
    const recipients = memberIds.filter((id) => id !== senderId);
    const [sender] = await db
      .select({ name: users.name, phone: users.phone })
      .from(users)
      .where(eq(users.id, senderId));
    const targets = await db
      .select({ id: devices.id, pushToken: devices.pushToken })
      .from(devices)
      .where(and(inArray(devices.userId, recipients), isNotNull(devices.pushToken), isUsable()));

    const notice = { conversationId, title: sender?.name ?? sender?.phone ?? "Chatara" };
    await Promise.all(
      targets.map(async ({ id, pushToken }) => {
        try {
          if (!pushToken || (await isWatching(id))) return;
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
  };
}

export type Notify = ReturnType<typeof createNotifier>;
