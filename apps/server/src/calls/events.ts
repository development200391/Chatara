import {
  type CallReply,
  callSignalSchema,
  type IncomingCall,
  idSchema,
  RING_SECONDS,
  startCallSchema,
} from "@chatara/shared";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { unauthorized } from "../auth/guard.ts";
import { isActive } from "../auth/sessions.ts";
import { findConversations } from "../chat/conversations.ts";
import type { SavedMessage } from "../chat/messages.ts";
import type { Database } from "../db/client.ts";
import { ApiError, parseInput, toFailure } from "../errors.ts";
import type { Notifier } from "../push/notify.ts";
import { enforceLimits } from "../rateLimit.ts";
import { type ChatServer, type ChatSocket, userRoom } from "../sockets.ts";
import {
  answerCall,
  type Call,
  dropCall,
  dropCallBetween,
  dropCallOf,
  type EndedCall,
  endCall,
  expireCall,
  findOwnCall,
  findRinging,
  listCalls,
  startCall,
} from "./calls.ts";
import { iceServersFor, type TurnOptions } from "./iceServers.ts";

/** Lebih lama dari ini, perangkatnya dianggap tidak terlihat dan ikut dikirimi notifikasi. */
const RING_REPLY_MS = 1500;
/** Panggilan diakhiri kalau salah satu perangkatnya terputus dari server selama ini. */
const GRACE_MS = 30_000;

type Side = "caller" | "callee";

/**
 * Sambungan yang sedang berbicara di satu sisi panggilan. Bukan ruangan perangkat, karena satu
 * browser bisa punya beberapa tab dan hanya satu yang dipakai menelepon.
 */
const callRoom = (callId: string, side: Side) => `call:${callId}:${side}`;
const parseRoom = (room: string) => room.match(/^call:(.+):(caller|callee)$/)?.slice(1);

interface CallEventsOptions {
  io: ChatServer;
  db: Database;
  redis: Redis;
  notify: Notifier;
  turn: TurnOptions | undefined;
  /** Mengirim pesan yang baru disimpan ke semua perangkat anggotanya. */
  publish: (saved: SavedMessage) => Promise<void>;
}

/** Sinyal panggilan. Suara dan gambarnya langsung antarperangkat, tidak lewat sini. */
export function createCallEvents(
  app: FastifyInstance,
  { io, db, redis, notify, turn, publish }: CallEventsOptions,
) {
  const timers = new Set<NodeJS.Timeout>();
  const inBackground = (task: Promise<unknown>) => {
    task.catch((error) => app.log.error(error));
  };
  function later(ms: number, task: () => Promise<unknown>) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      inBackground(task());
    }, ms);
    timers.add(timer);
  }

  async function announceEnd(ended: EndedCall | undefined) {
    if (!ended) return;
    const { call, outcome, saved } = ended;
    const { id: callId, callerId, calleeId } = call;
    io.in([callerId, calleeId].map(userRoom)).emit("call:ended", { callId, outcome });
    io.socketsLeave([callRoom(callId, "caller"), callRoom(callId, "callee")]);
    await publish(saved);
  }

  const stopRinging = async (id: string) => announceEnd(await expireCall(db, id));

  function endIfAbandoned(id: string, side: Side) {
    later(GRACE_MS, async () => {
      const sockets = await io.in(callRoom(id, side)).fetchSockets();
      if (sockets.length === 0) await announceEnd(await dropCall(db, id));
    });
  }

  async function join(socket: ChatSocket, id: string, side: Side) {
    await socket.join(callRoom(id, side));
    // Terputus tepat sebelum ini, jadi tidak ikut dihitung di `disconnecting`.
    if (!socket.connected) endIfAbandoned(id, side);
  }

  app.addHook("onReady", async () => {
    // Panggilan yang masih berjalan saat servernya dimatikan.
    for (const { id, calleeDeviceId } of await listCalls(db)) {
      endIfAbandoned(id, "caller");
      if (calleeDeviceId) endIfAbandoned(id, "callee");
      else later(RING_SECONDS * 1000, () => stopRinging(id));
    }
  });
  app.addHook("onClose", async () => {
    for (const timer of timers) clearTimeout(timer);
  });

  const toIncoming = ({ id, conversationId, kind, callerId }: Call): IncomingCall => ({
    id,
    conversationId,
    kind,
    callerId,
  });

  /** Chat yang masih kosong belum dikenal penerimanya, padahal nama peneleponnya ditampilkan. */
  async function introduce({ calleeId, conversationId }: Call, room: string) {
    const [conversation] = await findConversations(db, calleeId, conversationId);
    if (conversation) io.in(room).emit("conversation:updated", { conversation, messages: [] });
  }

  /** Berdering di semua perangkat penerima. Yang tidak sedang terlihat juga dikirimi notifikasi. */
  async function ring(call: Call) {
    await introduce(call, userRoom(call.calleeId));
    const replies = new Map<string, Promise<boolean>[]>();
    for (const { id, data } of await io.in(userRoom(call.calleeId)).fetchSockets()) {
      const visible = io
        .in(id)
        .timeout(RING_REPLY_MS)
        .emitWithAck("call:incoming", toIncoming(call))
        .then(([reply]) => reply?.visible === true)
        .catch(() => false);
      const { deviceId } = data.session;
      replies.set(deviceId, [...(replies.get(deviceId) ?? []), visible]);
    }
    await notify.call(call, "ringing", async (deviceId) => {
      if ((await Promise.all(replies.get(deviceId) ?? [])).includes(true)) return true;
      // Bisa sudah diangkat atau dibatalkan selama menunggu balasan di atas.
      return (await findRinging(db, call.calleeId))?.id !== call.id;
    });
  }

  function listen(socket: ChatSocket) {
    const { session } = socket.data;
    const { userId, deviceId } = session;

    /** Menjalankan satu permintaan, lalu membalasnya dengan izin memakai server TURN. */
    const answering =
      (handle: (input: unknown) => Promise<void>) =>
      async (input: unknown, reply: (result: CallReply) => void) => {
        if (typeof reply !== "function") return;
        try {
          if (!(await isActive(db, session))) throw unauthorized();
          await handle(input);
          reply({ ok: true, iceServers: iceServersFor(userId, turn) });
        } catch (error) {
          reply({ ok: false, ...toFailure(error, app.log).body });
        }
      };

    socket.on(
      "call:start",
      answering(async (input) => {
        const wanted = parseInput(startCallSchema, input);
        await enforceLimits(redis, "menelepon", [
          { key: `calls:${userId}`, max: 30, windowSeconds: 600 },
        ]);
        const started = await startCall(db, session, wanted);
        if ("busy" in started) {
          inBackground(publish(started.busy));
          throw new ApiError(409, "busy", "Sedang di panggilan lain.");
        }
        const { call } = started;
        await join(socket, call.id, "caller");
        later(RING_SECONDS * 1000, () => stopRinging(call.id));
        inBackground(ring(call));
      }),
    );

    socket.on(
      "call:answer",
      answering(async (input) => {
        const call = await answerCall(db, session, parseInput(idSchema, input));
        await join(socket, call.id, "callee");
        io.to(callRoom(call.id, "caller")).emit("call:answered", call.id);
        // Berhenti berdering di perangkat lain milik penerima.
        socket.to(userRoom(userId)).emit("call:ended", { callId: call.id, outcome: "answered" });
        inBackground(notify.call(call, "over", async (id) => id === deviceId));
      }),
    );

    socket.on(
      "call:resume",
      answering(async (input) => {
        const call = await findOwnCall(db, session, parseInput(idSchema, input));
        const side = call.callerDeviceId === deviceId ? "caller" : "callee";
        await join(socket, call.id, side);
      }),
    );

    // Diteruskan tanpa menunggu apa pun, supaya urutannya tidak berubah.
    socket.on("call:signal", (input) => {
      const signal = callSignalSchema.safeParse(input).data;
      if (!signal) return;
      const { callId } = signal;
      const isIn = (side: Side) => socket.rooms.has(callRoom(callId, side));
      if (isIn("caller")) io.to(callRoom(callId, "callee")).emit("call:signal", signal);
      else if (isIn("callee")) io.to(callRoom(callId, "caller")).emit("call:signal", signal);
    });

    socket.on("call:end", (input) => {
      const id = idSchema.safeParse(input).data;
      if (id) inBackground(endCall(db, session, id).then(announceEnd));
    });

    socket.on("disconnecting", () => {
      for (const room of socket.rooms) {
        const [id, side] = parseRoom(room) ?? [];
        if (id) endIfAbandoned(id, side as Side);
      }
    });

    // Aplikasinya baru dibuka karena ada notifikasi panggilan.
    inBackground(
      findRinging(db, userId).then(async (call) => {
        if (!call) return;
        await introduce(call, socket.id);
        socket.emit("call:incoming", toIncoming(call), () => {});
      }),
    );
  }

  return {
    listen,
    async endBetween(userId: string, otherId: string) {
      await announceEnd(await dropCallBetween(db, userId, otherId));
    },
    async endOf(userId: string) {
      await announceEnd(await dropCallOf(db, userId));
    },
  };
}
