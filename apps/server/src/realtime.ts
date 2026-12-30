import {
  type ClientEvents,
  type Message,
  newMessageSchema,
  receiptSchema,
  type ServerEvents,
  type User,
} from "@chatara/shared";
import type { FastifyInstance } from "fastify";
import { type DefaultEventsMap, Server } from "socket.io";
import { type PrivateOptions, unauthorized } from "./auth/guard.ts";
import { isActive } from "./auth/sessions.ts";
import { readAccessToken, type Session } from "./auth/tokens.ts";
import { findPartnerIds } from "./chat/conversations.ts";
import type { GroupUpdate } from "./chat/groups.ts";
import { saveMessage } from "./chat/messages.ts";
import { saveReceipt } from "./chat/receipts.ts";
import { parseInput, toFailure } from "./errors.ts";
import { requireUploaded } from "./files/files.ts";
import type { FileStorage } from "./files/storage.ts";
import type { Notify } from "./push/notify.ts";

/** Perangkat yang tidak menjawab selama ini dianggap sudah tidak terhubung. */
const REPLY_TIMEOUT_MS = 5000;

const userRoom = (userId: string) => `user:${userId}`;
const deviceRoom = (deviceId: string) => `device:${deviceId}`;

export interface Realtime {
  /** Memutus sambungan perangkat yang dikeluarkan. */
  disconnectDevice: (deviceId: string) => void;
  /** Memberi tahu semua perangkat anggota bahwa grupnya berubah. */
  announceGroup: (update: GroupUpdate) => void;
  /** Memberi tahu perangkat pengguna ini dan teman chatnya bahwa profilnya berubah. */
  announceUser: (user: User) => Promise<void>;
}

export function createRealtime(
  app: FastifyInstance,
  { db, jwtSecret, notify, storage }: PrivateOptions & { notify: Notify; storage: FileStorage },
): Realtime {
  const io = new Server<ClientEvents, ServerEvents, DefaultEventsMap, { session: Session }>(
    app.server,
    { serveClient: false, maxHttpBufferSize: 256 * 1024 },
  );

  // Tanpa ini, Fastify menunggu semua sambungan putus sendiri saat server dimatikan.
  app.addHook("preClose", async () => {
    io.local.disconnectSockets(true);
  });
  app.addHook("onClose", async () => {
    await io.close();
  });

  io.use(async (socket, next) => {
    try {
      const { token } = socket.handshake.auth;
      const session =
        typeof token === "string" ? await readAccessToken(jwtSecret, token) : undefined;
      if (!session || !(await isActive(db, session))) return next(new Error("unauthorized"));
      socket.data.session = session;
      next();
    } catch (error) {
      app.log.error(error);
      next(new Error("internal"));
    }
  });

  io.on("connection", (socket) => {
    const { session } = socket.data;
    socket.join([userRoom(session.userId), deviceRoom(session.deviceId)]);

    // Dicek lagi setelah masuk ruangan, untuk perangkat yang dikeluarkan tepat saat menyambung.
    isActive(db, session).then(
      (active) => active || socket.disconnect(true),
      () => socket.disconnect(true),
    );

    socket.on("message:send", async (input, reply) => {
      if (typeof reply !== "function") return;
      try {
        const newMessage = parseInput(newMessageSchema, input);
        if (!(await isActive(db, session))) throw unauthorized();
        const { fileId } = newMessage;
        if (fileId) await requireUploaded(db, storage, session.userId, fileId);
        const { message, memberIds, isNew } = await saveMessage(db, session, newMessage);
        reply({ ok: true, seq: message.seq, createdAt: message.createdAt });
        // Yang dikirim ulang sudah pernah disiarkan. Kalau disiarkan lagi, notifikasinya dobel.
        if (isNew) {
          publish(message, memberIds, socket.id).catch((error) => app.log.error(error));
        }
      } catch (error) {
        reply({ ok: false, ...toFailure(error, app.log).body });
      }
    });

    // Tanpa balasan. Yang hilang di jalan dikirim lagi saat perangkatnya menyambung lagi.
    socket.on("receipt:send", async (input) => {
      try {
        const receipt = parseInput(receiptSchema, input);
        const { userId } = session;
        const saved = await saveReceipt(db, userId, receipt);
        if (!saved) return;
        const { seq, senderIds } = saved;
        socket
          .to([userId, ...senderIds].map(userRoom))
          .emit("receipt:new", { ...receipt, seq, userId });
      } catch (error) {
        toFailure(error, app.log);
      }
    });
  });

  /** Ke semua perangkat semua anggota, termasuk perangkat lain milik pengirim. */
  async function publish(message: Message, memberIds: string[], senderSocketId: string) {
    const sockets = await io.in(memberIds.map(userRoom)).except(senderSocketId).fetchSockets();
    // Satu perangkat bisa punya beberapa sambungan, contohnya beberapa tab di browser.
    const replies = new Map<string, Promise<boolean>[]>();
    for (const { id, data } of sockets) {
      const visible = io
        .in(id)
        .timeout(REPLY_TIMEOUT_MS)
        .emitWithAck("message:new", message)
        .then(([reply]) => reply?.visible === true)
        .catch(() => false);
      const { deviceId } = data.session;
      replies.set(deviceId, [...(replies.get(deviceId) ?? []), visible]);
    }
    await notify(message, memberIds, async (deviceId) =>
      (await Promise.all(replies.get(deviceId) ?? [])).includes(true),
    );
  }

  return {
    disconnectDevice: (deviceId) => {
      io.in(deviceRoom(deviceId)).disconnectSockets(true);
    },
    announceGroup: ({ views, messages }) => {
      if (messages.length === 0) return;
      for (const [userId, conversation] of views) {
        io.in(userRoom(userId)).emit("conversation:updated", { conversation, messages });
      }
    },
    announceUser: async (user) => {
      const ids = [user.id, ...(await findPartnerIds(db, user.id))];
      io.in(ids.map(userRoom)).emit("user:updated", user);
    },
  };
}
