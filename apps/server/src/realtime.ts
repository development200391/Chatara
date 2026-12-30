import {
  type ClientEvents,
  type Message,
  newMessageSchema,
  type ServerEvents,
} from "@chatara/shared";
import type { FastifyInstance } from "fastify";
import { type DefaultEventsMap, Server } from "socket.io";
import { type PrivateOptions, unauthorized } from "./auth/guard.ts";
import { isActive } from "./auth/sessions.ts";
import { readAccessToken, type Session } from "./auth/tokens.ts";
import { saveMessage } from "./chat/messages.ts";
import { parseInput, toFailure } from "./errors.ts";

const userRoom = (userId: string) => `user:${userId}`;
const deviceRoom = (deviceId: string) => `device:${deviceId}`;

export interface Realtime {
  /** Memutus sambungan perangkat yang dikeluarkan. */
  disconnectDevice: (deviceId: string) => void;
}

export function createRealtime(app: FastifyInstance, { db, jwtSecret }: PrivateOptions): Realtime {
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
        const { message, memberIds } = await saveMessage(db, session, newMessage);
        reply({ ok: true, seq: message.seq, createdAt: message.createdAt });
        publish(message, memberIds, socket.id);
      } catch (error) {
        reply({ ok: false, ...toFailure(error, app.log).body });
      }
    });
  });

  /** Ke semua perangkat semua anggota, termasuk perangkat lain milik pengirim. */
  function publish(message: Message, memberIds: string[], senderSocketId: string) {
    io.to(memberIds.map(userRoom)).except(senderSocketId).emit("message:new", message);
  }

  return {
    disconnectDevice: (deviceId) => {
      io.in(deviceRoom(deviceId)).disconnectSockets(true);
    },
  };
}
