import {
  type Conversation,
  idSchema,
  isChangeKind,
  newMessageSchema,
  type Person,
  type Presence,
  receiptSchema,
} from "@chatara/shared";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { Server } from "socket.io";
import { z } from "zod";
import { canSeeActivity, findTypingAudience, lastSeenOf, markSeen } from "./activity.ts";
import { type PrivateOptions, unauthorized } from "./auth/guard.ts";
import { isActive } from "./auth/sessions.ts";
import { readAccessToken } from "./auth/tokens.ts";
import { createCallEvents } from "./calls/events.ts";
import type { TurnOptions } from "./calls/iceServers.ts";
import { findPartnerIds } from "./chat/conversations.ts";
import type { GroupUpdate } from "./chat/groups.ts";
import { type SavedMessage, saveMessage } from "./chat/messages.ts";
import { saveReceipt } from "./chat/receipts.ts";
import { parseInput, toFailure } from "./errors.ts";
import { removeIfUnused, requireUploaded } from "./files/files.ts";
import type { FileStorage } from "./files/storage.ts";
import type { Notifier } from "./push/notify.ts";
import { type ChatServer, userRoom } from "./sockets.ts";

/** Perangkat yang tidak menjawab selama ini dianggap sudah tidak terhubung. */
const REPLY_TIMEOUT_MS = 5000;
/** Aplikasinya mengirim paling sering setiap detik. Yang lebih sering dari ini diabaikan. */
const TYPING_INTERVAL_MS = 500;

const deviceRoom = (deviceId: string) => `device:${deviceId}`;
/** Yang sedang melihat status pengguna ini. */
const watcherRoom = (userId: string) => `watcher:${userId}`;

const unknownPresence = (userId: string): Presence => ({
  userId,
  isOnline: false,
  lastSeenAt: null,
});

export interface Realtime {
  /** Memutus sambungan perangkat yang dikeluarkan. */
  disconnectDevice: (deviceId: string) => void;
  /** Memberi tahu perangkat ini bahwa ada kiriman kunci untuk diambil. */
  announceEnvelopes: (deviceIds: string[]) => void;
  /** Memberi tahu semua perangkat anggota bahwa grupnya berubah. */
  announceGroup: (update: GroupUpdate) => void;
  /** Memberi tahu semua perangkat `userId` setelah ia memblokir `otherId` atau membukanya lagi. */
  announceBlock: (userId: string, otherId: string, conversation: Conversation) => Promise<void>;
  /** Memberi tahu perangkat pengguna ini dan teman chatnya bahwa profilnya berubah. */
  announceUser: (user: Person) => Promise<void>;
  /** Mengakhiri panggilannya yang sedang berjalan, dari perangkat mana pun. */
  endCalls: (userId: string) => Promise<void>;
  /** Dipanggil begitu statusnya disembunyikan. */
  hideActivity: (userId: string) => Promise<void>;
}

interface RealtimeOptions extends PrivateOptions {
  redis: Redis;
  notify: Notifier;
  storage: FileStorage;
  turn?: TurnOptions | undefined;
}

export function createRealtime(
  app: FastifyInstance,
  { db, redis, jwtSecret, notify, storage, turn }: RealtimeOptions,
): Realtime {
  const io: ChatServer = new Server(app.server, {
    serveClient: false,
    maxHttpBufferSize: 256 * 1024,
  });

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

  const calls = createCallEvents(app, { io, db, redis, notify, turn, publish });

  io.on("connection", (socket) => {
    const { session } = socket.data;
    socket.join([userRoom(session.userId), deviceRoom(session.deviceId)]);
    calls.listen(socket);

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
        const saved = await saveMessage(db, session, newMessage);
        const { message, isNew, detachedFileId } = saved;
        reply({ ok: true, seq: message.seq, createdAt: message.createdAt });
        // Yang dikirim ulang sudah pernah disiarkan. Kalau disiarkan lagi, notifikasinya dobel.
        if (isNew) {
          publish(saved, socket.id).catch((error) => app.log.error(error));
        }
        if (detachedFileId) {
          // Kalau gagal, dihapus oleh pembersihan rutin.
          removeIfUnused(db, storage, detachedFileId).catch((error) => app.log.error(error));
        }
      } catch (error) {
        reply({ ok: false, ...toFailure(error, app.log).body });
      }
    });

    // Event di bawah ini tidak dibalas. Kabar baca yang hilang di jalan dikirim lagi saat
    // perangkatnya menyambung lagi, dan yang lain cepat tergantikan.
    const { userId } = session;
    const quietly =
      <Input>(handle: (input: Input) => Promise<void>) =>
      (input: Input) => {
        handle(input).catch((error) => toFailure(error, app.log));
      };

    socket.on(
      "receipt:send",
      quietly(async (input) => {
        const receipt = parseInput(receiptSchema, input);
        const saved = await saveReceipt(db, userId, receipt);
        if (!saved) return;
        const { seq, senderIds } = saved;
        socket
          .to([userId, ...senderIds].map(userRoom))
          .emit("receipt:new", { ...receipt, seq, userId });
      }),
    );

    async function setActive(isActive: boolean) {
      if ((socket.data.isActive ?? false) === isActive) return;
      socket.data.isActive = isActive;
      // Juga saat mulai aktif, supaya ada catatannya kalau servernya mati mendadak.
      await markSeen(redis, userId);
      io.in(watcherRoom(userId)).emit("presence", await presenceOf(userId));
    }
    socket.on(
      "presence:active",
      quietly(async (input) => setActive(parseInput(z.boolean(), input))),
    );
    socket.on(
      "disconnect",
      quietly(() => setActive(false)),
    );

    socket.on(
      "presence:watch",
      quietly(async (input) => {
        const wanted = parseInput(idSchema.nullable(), input);
        const { watching } = socket.data;
        if (watching) socket.leave(watcherRoom(watching));
        socket.data.watching = wanted;
        if (!wanted || !(await canSeeActivity(db, userId, wanted))) return;
        // Selama dicek, bisa saja sudah pindah ke orang lain.
        if (socket.data.watching !== wanted) return;
        // Masuk dulu, supaya perubahan selama statusnya diambil tidak terlewat.
        await socket.join(watcherRoom(wanted));
        socket.emit("presence", await presenceOf(wanted));
      }),
    );

    let lastTyping = 0;
    socket.on(
      "typing",
      quietly(async (input) => {
        const conversationId = parseInput(idSchema, input);
        if (Date.now() - lastTyping < TYPING_INTERVAL_MS) return;
        lastTyping = Date.now();
        const audience = await findTypingAudience(db, userId, conversationId);
        // Tanpa tujuan, Socket.IO mengirimnya ke semua orang.
        if (audience.length === 0) return;
        io.to(audience.map(userRoom)).emit("typing", { conversationId, userId });
      }),
    );
  });

  /** Online berarti Chatara sedang terlihat di salah satu perangkatnya. */
  async function presenceOf(userId: string): Promise<Presence> {
    const sockets = await io.in(userRoom(userId)).fetchSockets();
    return {
      userId,
      isOnline: sockets.some(({ data }) => data.isActive),
      lastSeenAt: await lastSeenOf(redis, userId),
    };
  }

  /** Perangkat `viewerId` berhenti melihat status `userId`, atau status siapa pun. */
  async function stopWatching(viewerId: string, userId?: string) {
    for (const socket of await io.in(userRoom(viewerId)).fetchSockets()) {
      const { watching } = socket.data;
      if (!watching || (userId && watching !== userId)) continue;
      socket.leave(watcherRoom(watching));
      socket.emit("presence", unknownPresence(watching));
    }
  }

  /** Ke semua perangkat semua anggota, termasuk perangkat lain milik pengirim. */
  async function publish(
    { message, memberIds, hiddenFrom = [] }: SavedMessage,
    senderSocketId?: string,
  ) {
    const sockets = await io
      .in(memberIds.map(userRoom))
      .except(senderSocketId ?? [])
      .fetchSockets();
    // Satu perangkat bisa punya beberapa sambungan, contohnya beberapa tab di browser.
    const replies = new Map<string, Promise<boolean>[]>();
    for (const { id, data } of sockets) {
      const isHidden = hiddenFrom.includes(data.session.userId);
      const visible = io
        .in(id)
        .timeout(REPLY_TIMEOUT_MS)
        .emitWithAck("message:new", isHidden ? { ...message, payload: "" } : message)
        .then(([reply]) => reply?.visible === true)
        .catch(() => false);
      const { deviceId } = data.session;
      replies.set(deviceId, [...(replies.get(deviceId) ?? []), visible]);
    }
    if (isChangeKind(message.kind)) return;
    await notify.message(message, memberIds, async (deviceId) =>
      (await Promise.all(replies.get(deviceId) ?? [])).includes(true),
    );
  }

  return {
    disconnectDevice: (deviceId) => {
      io.in(deviceRoom(deviceId)).disconnectSockets(true);
    },
    announceEnvelopes: (deviceIds) => {
      // Tanpa tujuan, Socket.IO mengirimnya ke semua orang.
      if (deviceIds.length > 0) io.to(deviceIds.map(deviceRoom)).emit("envelopes:new");
    },
    announceGroup: ({ views, messages }) => {
      if (messages.length === 0) return;
      for (const [userId, conversation] of views) {
        io.in(userRoom(userId)).emit("conversation:updated", { conversation, messages });
      }
    },
    announceBlock: async (userId, otherId, conversation) => {
      io.in(userRoom(userId)).emit("conversation:updated", { conversation, messages: [] });
      if (!conversation.isBlocked) return;
      await Promise.all([
        stopWatching(userId, otherId),
        stopWatching(otherId, userId),
        calls.endBetween(userId, otherId),
      ]);
    },
    announceUser: async (user) => {
      const ids = [user.id, ...(await findPartnerIds(db, user.id))];
      io.in(ids.map(userRoom)).emit("user:updated", user);
    },
    endCalls: calls.endOf,
    hideActivity: async (userId) => {
      const watchers = io.in(watcherRoom(userId));
      watchers.emit("presence", unknownPresence(userId));
      watchers.socketsLeave(watcherRoom(userId));
      // Perangkatnya sendiri juga berhenti melihat status orang lain.
      await stopWatching(userId);
    },
  };
}
