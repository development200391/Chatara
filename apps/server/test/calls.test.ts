import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  type CallKind,
  type CallReply,
  type CallSignal,
  callRecordSchema,
  callReplySchema,
  type Message,
  type PushNotice,
  sendReplySchema,
} from "@chatara/shared";
import { eq } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { dropCall, expireCall } from "../src/calls/calls.ts";
import { calls } from "../src/db/schema.ts";
import type { PushSenders, SendPush } from "../src/push/send.ts";
import {
  app,
  call,
  database,
  hasServices,
  login,
  messagesIn,
  openChat,
  redis,
  secret,
  storage,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

const sends: { token: string; notice: PushNotice }[] = [];
const sendWeb: SendPush<"web"> = async ({ endpoint }, notice) => {
  sends.push({ token: endpoint, notice });
  return "sent";
};
const sendAndroid: SendPush<"android"> = async ({ token }, notice) => {
  sends.push({ token, notice });
  return "sent";
};
const senders: PushSenders = { web: { key: "kunci-publik", send: sendWeb }, android: sendAndroid };
const turn = { urls: ["turn:127.0.0.1:3478"], secret: "rahasia-turn-khusus-tes-32-karakter!" };

/** Waktu untuk kiriman yang seharusnya tidak ada. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
const WAIT = { timeout: 3000, interval: 10 };

describe.skipIf(!hasServices)("panggilan", () => {
  useLogin(senders, turn);

  let url = "";
  const open: Socket[] = [];
  const inboxes = new Map<Socket, [string, unknown][]>();
  beforeAll(async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const socket of open.splice(0)) socket.close();
    inboxes.clear();
    sends.length = 0;
  });

  /** `visible` berisi `null` untuk perangkat yang tidak pernah membalas. */
  const connect = async (session: Login, visible: boolean | null = true) => {
    const socket = io(url, {
      auth: { token: session.accessToken },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    const inbox: [string, unknown][] = [];
    inboxes.set(socket, inbox);
    socket.onAny((event: string, value: unknown, reply?: unknown) => {
      inbox.push([event, value]);
      if (typeof reply === "function" && visible !== null) reply({ visible });
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return socket;
  };
  const got = <Value = unknown>(socket: Socket, event: string) =>
    (inboxes.get(socket) ?? [])
      .filter(([name]) => name === event)
      .map(([, value]) => value as Value);
  const waitFor = async <Value = unknown>(socket: Socket, event: string, count = 1) => {
    await vi.waitFor(() => expect(got(socket, event)).toHaveLength(count), WAIT);
    return got<Value>(socket, event);
  };

  const ask = async (socket: Socket, event: string, input: unknown): Promise<CallReply> =>
    callReplySchema.parse(await socket.timeout(5000).emitWithAck(event, input));
  const start = async (
    socket: Socket,
    conversationId: string,
    kind: CallKind = "voice",
    id = uuidv7(),
  ) => ({ id, reply: await ask(socket, "call:start", { id, conversationId, kind }) });
  const started = async (socket: Socket, conversationId: string, kind: CallKind = "voice") => {
    const { id, reply } = await start(socket, conversationId, kind);
    expect(reply).toMatchObject({ ok: true });
    return id;
  };
  const answer = async (socket: Socket, id: string) =>
    expect(await ask(socket, "call:answer", id)).toMatchObject({ ok: true });
  const failed = (error: string) => ({ ok: false, error });

  /** `a` akan menelepon `b`, yang memakai dua perangkat. */
  const pair = async () => {
    const a = await login("web");
    const b = await login("web");
    const b2 = await login("android", b.phone);
    const { id } = await openChat(a.accessToken, b.user.id);
    const caller = await connect(a);
    const first = await connect(b);
    const second = await connect(b2);
    return { a, b, b2, id, caller, first, second };
  };
  /** Orang baru beserta chat 1-on-1 dengan `other`. */
  const stranger = async (other: Login) => {
    const person = await login("web");
    const { id } = await openChat(person.accessToken, other.user.id);
    return { person, id, socket: await connect(person) };
  };
  const rowsOf = (conversationId: string) =>
    database.db.select().from(calls).where(eq(calls.conversationId, conversationId));
  const recordsOf = async (conversationId: string) =>
    (await messagesIn(conversationId))
      .filter((message) => message.kind === "call")
      .map(({ senderId, payload }) => ({
        senderId,
        ...callRecordSchema.parse(JSON.parse(payload)),
      }));
  const recorded = async (conversationId: string) => {
    await vi.waitFor(async () => expect(await recordsOf(conversationId)).not.toEqual([]), WAIT);
    await settle();
    return recordsOf(conversationId);
  };

  /** Menangkap timer server dengan lama ini, supaya bisa dijalankan tanpa menunggu. */
  const catchTimers = () => {
    const spy = vi.spyOn(globalThis, "setTimeout");
    return (ms: number) => {
      const found = spy.mock.calls.filter(([, delay]) => delay === ms);
      expect(found).not.toHaveLength(0);
      for (const [task] of found) (task as () => void)();
    };
  };

  test("berdering di semua perangkat penerima, setelah chatnya dikenalkan", async () => {
    const { a, id, caller, first, second } = await pair();
    const { id: callId, reply } = await start(caller, id, "video");
    expect(reply).toMatchObject({ ok: true, iceServers: [{ urls: turn.urls }] });
    const servers = reply.ok ? reply.iceServers : [];
    expect(servers[0]?.username).toMatch(new RegExp(`^\\d+:${a.user.id}$`));

    for (const socket of [first, second]) {
      const [incoming] = await waitFor(socket, "call:incoming");
      expect(incoming).toStrictEqual({
        id: callId,
        conversationId: id,
        kind: "video",
        callerId: a.user.id,
      });
      const names = (inboxes.get(socket) ?? []).map(([name]) => name);
      expect(names).toEqual(["conversation:updated", "call:incoming"]);
      expect(got(socket, "conversation:updated")[0]).toMatchObject({ conversation: { id } });
    }
    expect(got(caller, "call:incoming")).toHaveLength(0);
  });

  test("diangkat di satu perangkat: yang lain berhenti berdering dan terlambat", async () => {
    const { id, caller, first, second } = await pair();
    const callId = await started(caller, id);
    await waitFor(second, "call:incoming");
    await answer(first, callId);
    expect(await waitFor(caller, "call:answered")).toEqual([callId]);
    expect(await waitFor(second, "call:ended")).toEqual([{ callId, outcome: "answered" }]);
    expect(await ask(second, "call:answer", callId)).toMatchObject(failed("not_found"));
    await settle();
    expect(got(first, "call:ended")).toHaveLength(0);
    expect(got(caller, "call:ended")).toHaveLength(0);
  });

  test("penelepon tidak bisa mengangkat panggilannya sendiri", async () => {
    const { id, caller } = await pair();
    const callId = await started(caller, id);
    expect(await ask(caller, "call:answer", callId)).toMatchObject(failed("not_found"));
    expect(await ask(caller, "call:answer", "bukan-id")).toMatchObject(failed("invalid_request"));
  });

  test("sinyal hanya sampai ke sambungan yang sedang berbicara di sisi lawan", async () => {
    const { a, b, id, caller, first, second } = await pair();
    const tab = await connect(a);
    const other = await stranger(b);
    const callId = await started(caller, id);
    await waitFor(first, "call:incoming");
    const everyone = [caller, tab, first, second, other.socket];
    const signal = (socket: Socket, data: string) => socket.emit("call:signal", { callId, data });
    const nothing = async () => {
      await settle();
      for (const socket of everyone) expect(got(socket, "call:signal")).toHaveLength(0);
    };

    signal(caller, "terlalu awal");
    signal(first, "belum diangkat");
    await nothing();

    await answer(first, callId);
    signal(caller, "tawaran");
    signal(first, "jawaban");
    expect(await waitFor<CallSignal>(first, "call:signal")).toEqual([{ callId, data: "tawaran" }]);
    expect(await waitFor<CallSignal>(caller, "call:signal")).toEqual([{ callId, data: "jawaban" }]);

    for (const socket of [tab, second, other.socket]) signal(socket, "penyusup");
    caller.emit("call:signal", { callId, data: "" });
    caller.emit("call:signal", null);
    await settle();
    expect(got(caller, "call:signal")).toHaveLength(1);
    expect(got(first, "call:signal")).toHaveLength(1);
    for (const socket of [tab, second, other.socket]) {
      expect(got(socket, "call:signal")).toHaveLength(0);
    }
  });

  test("diakhiri setelah diangkat: kedua sisi diberi tahu dan tercatat sekali", async () => {
    const { a, id, caller, first } = await pair();
    const callId = await started(caller, id, "video");
    await answer(first, callId);
    first.emit("call:end", callId);
    const ended = { callId, outcome: "answered" };
    expect(await waitFor(caller, "call:ended")).toEqual([ended]);
    await vi.waitFor(() => expect(got(first, "call:ended")).toContainEqual(ended), WAIT);
    expect(await recorded(id)).toEqual([
      {
        id: callId,
        senderId: a.user.id,
        kind: "video",
        outcome: "answered",
        seconds: expect.any(Number),
      },
    ]);
    expect(await rowsOf(id)).toEqual([]);
    const [message] = await waitFor<Message>(first, "message:new");
    expect(message).toMatchObject({ kind: "call", senderId: a.user.id });
    // ID pesannya sendiri sengaja berbeda dari ID panggilan.
    expect(message?.id).not.toBe(callId);
  });

  test.each([
    ["ditolak penerima", "declined"],
    ["dibatalkan penelepon", "missed"],
  ])("%s tercatat %s", async (_name, outcome) => {
    const { a, id, caller, first, second } = await pair();
    const callId = await started(caller, id);
    await waitFor(second, "call:incoming");
    (outcome === "declined" ? second : caller).emit("call:end", callId);
    for (const socket of [caller, first, second]) {
      expect(await waitFor(socket, "call:ended")).toEqual([{ callId, outcome }]);
    }
    expect(await recorded(id)).toEqual([
      { id: callId, senderId: a.user.id, kind: "voice", outcome, seconds: 0 },
    ]);
    expect(await rowsOf(id)).toEqual([]);
  });

  test("diakhiri dua kali dan dari dua sisi bersamaan hanya membuat satu catatan", async () => {
    const { id, caller, first } = await pair();
    const callId = await started(caller, id);
    await answer(first, callId);
    for (const socket of [caller, first, caller, first]) socket.emit("call:end", callId);
    expect(await recorded(id)).toHaveLength(1);
    expect(got(caller, "call:ended")).toHaveLength(1);
  });

  test("orang luar dan perangkat lain penelepon tidak bisa mengakhiri", async () => {
    const { a, b, id, caller, first, second } = await pair();
    const tab = await connect(await login("desktop", a.phone));
    const other = await stranger(b);
    const callId = await started(caller, id);
    tab.emit("call:end", callId);
    other.socket.emit("call:end", callId);
    await settle();
    expect(await rowsOf(id)).toHaveLength(1);
    // Setelah diangkat, perangkat lain penerima juga tidak bisa.
    await answer(first, callId);
    second.emit("call:end", callId);
    await settle();
    expect(await rowsOf(id)).toHaveLength(1);
  });

  test("sedang sibuk: ditolak, dan yang ditelepon mendapat catatan", async () => {
    const { b, id, caller, first } = await pair();
    await started(caller, id);
    await waitFor(first, "call:incoming");
    const third = await stranger(b);
    const { id: busyId, reply } = await start(third.socket, third.id);
    expect(reply).toMatchObject(failed("busy"));
    expect(await recorded(third.id)).toEqual([
      { id: busyId, senderId: third.person.user.id, kind: "voice", outcome: "busy", seconds: 0 },
    ]);
    expect(await rowsOf(third.id)).toEqual([]);
    expect(got(first, "call:incoming")).toHaveLength(1);
    expect(await rowsOf(id)).toHaveLength(1);
  });

  test("menelepon dua kali sekaligus dari orang yang sama: satu busy", async () => {
    const { a, id, caller } = await pair();
    const other = await stranger(a);
    const tab = await connect(await login("desktop", a.phone));
    const replies = await Promise.all([start(caller, id), start(tab, other.id)]);
    expect(replies.map(({ reply }) => (reply.ok ? "ok" : reply.error)).sort()).toEqual([
      "busy",
      "ok",
    ]);
    await settle();
    // Kesibukan sendiri tidak dicatat.
    expect([...(await recordsOf(id)), ...(await recordsOf(other.id))]).toEqual([]);
  });

  test("saling menelepon bersamaan: tepat satu yang berhasil", async () => {
    const { id, caller, first } = await pair();
    const replies = await Promise.all([start(caller, id), start(first, id)]);
    expect(replies.map(({ reply }) => (reply.ok ? "ok" : reply.error)).sort()).toEqual([
      "busy",
      "ok",
    ]);
    expect(await rowsOf(id)).toHaveLength(1);
    expect(await recordsOf(id)).toEqual([]);
  });

  test("menolak grup, bukan anggota, input rusak, dan ID yang sudah dipakai", async () => {
    const { a, b, id, caller } = await pair();
    const group = await call("POST", "/v1/conversations", a.accessToken, {
      type: "group",
      id: uuidv7(),
      title: "Arisan",
      memberIds: [b.user.id],
    });
    expect((await start(caller, group.json().id)).reply).toMatchObject(failed("invalid_request"));

    const other = await stranger(await login("web"));
    expect((await start(other.socket, id)).reply).toMatchObject(failed("not_found"));
    expect((await start(caller, uuidv7())).reply).toMatchObject(failed("not_found"));

    for (const input of [
      null,
      {},
      { id: "x", conversationId: id, kind: "voice" },
      { id: uuidv7(), conversationId: id, kind: "lain" },
    ]) {
      expect(await ask(caller, "call:start", input)).toMatchObject(failed("invalid_request"));
    }

    const callId = await started(caller, id);
    const reused = await start(other.socket, other.id, "voice", callId);
    expect(reused.reply).toMatchObject(failed("invalid_request"));
    expect(await rowsOf(other.id)).toEqual([]);
  });

  test("diblokir, dari arah mana pun: forbidden", async () => {
    const { a, b, id, caller, first } = await pair();
    expect((await call("PUT", `/v1/blocks/${b.user.id}`, a.accessToken)).statusCode).toBe(200);
    for (const socket of [caller, first]) {
      expect((await start(socket, id)).reply).toMatchObject(failed("forbidden"));
    }
    expect(await rowsOf(id)).toEqual([]);
  });

  test.each([
    ["berdering", "missed"],
    ["sudah diangkat", "answered"],
  ])("memblokir saat %s mengakhiri panggilan (%s)", async (state, outcome) => {
    const { a, b, id, caller, first } = await pair();
    const callId = await started(caller, id);
    await waitFor(first, "call:incoming");
    if (state === "sudah diangkat") await answer(first, callId);
    await call("PUT", `/v1/blocks/${a.user.id}`, b.accessToken);
    await vi.waitFor(() => expect(got(caller, "call:ended")).toEqual([{ callId, outcome }]), WAIT);
    expect(await recorded(id)).toMatchObject([{ outcome }]);
    expect(await rowsOf(id)).toEqual([]);
  });

  test("tersambung lagi: perangkat yang berbicara melanjutkan, yang lain ditolak", async () => {
    const { a, b, b2, id, caller, first } = await pair();
    const callId = await started(caller, id);
    await answer(first, callId);
    caller.close();
    first.close();
    const caller2 = await connect(a);
    const first2 = await connect(b);
    const spare = await connect(b2);
    expect(await ask(spare, "call:resume", callId)).toMatchObject(failed("not_found"));
    expect(await ask(caller2, "call:resume", callId)).toMatchObject({ ok: true });
    expect(await ask(first2, "call:resume", callId)).toMatchObject({ ok: true });
    caller2.emit("call:signal", { callId, data: "lagi" });
    first2.emit("call:signal", { callId, data: "juga" });
    expect(await waitFor(first2, "call:signal")).toEqual([{ callId, data: "lagi" }]);
    expect(await waitFor(caller2, "call:signal")).toEqual([{ callId, data: "juga" }]);
    expect(got(spare, "call:signal")).toHaveLength(0);
  });

  test("baru tersambung saat masih berdering langsung mendapat panggilannya", async () => {
    const { a, b, id, caller, first } = await pair();
    const callId = await started(caller, id);
    const late = await connect(await login("desktop", b.phone));
    expect(await waitFor(late, "call:incoming")).toEqual([
      { id: callId, conversationId: id, kind: "voice", callerId: a.user.id },
    ]);
    expect((inboxes.get(late) ?? [])[0]?.[0]).toBe("conversation:updated");

    await answer(first, callId);
    const later = await connect(await login("desktop", b.phone));
    await settle();
    expect(got(later, "call:incoming")).toHaveLength(0);
  });

  test("terlalu lama berdering: diakhiri sebagai missed", async () => {
    const { id, caller, first } = await pair();
    const run = catchTimers();
    const callId = await started(caller, id);
    run(45_000);
    expect(await waitFor(caller, "call:ended")).toEqual([{ callId, outcome: "missed" }]);
    await waitFor(first, "call:ended");
    expect(await recorded(id)).toMatchObject([{ outcome: "missed" }]);
  });

  test("menghilang: diakhiri setelah tenggang, kecuali sudah tersambung lagi", async () => {
    const { b, id, caller, first } = await pair();
    const callId = await started(caller, id);
    await answer(first, callId);

    let run = catchTimers();
    first.close();
    await settle();
    const again = await connect(b);
    expect(await ask(again, "call:resume", callId)).toMatchObject({ ok: true });
    run(30_000);
    await settle();
    expect(await rowsOf(id)).toHaveLength(1);
    expect(got(caller, "call:ended")).toHaveLength(0);

    vi.restoreAllMocks();
    run = catchTimers();
    again.close();
    await settle();
    run(30_000);
    expect(await waitFor(caller, "call:ended")).toEqual([{ callId, outcome: "answered" }]);
    expect(await rowsOf(id)).toEqual([]);
  });

  test("terputus sebelum sempat bergabung tetap diberi tenggang", async () => {
    const { a, id, caller } = await pair();
    // Baris penggunanya dikunci, supaya `call:start` tertahan sampai soketnya sudah putus.
    const lock = await database.pool.connect();
    let run: ReturnType<typeof catchTimers>;
    try {
      await lock.query("BEGIN");
      await lock.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [a.user.id]);
      caller.emit("call:start", { id: uuidv7(), conversationId: id, kind: "voice" }, () => {});
      await settle();
      caller.close();
      await settle();
      run = catchTimers();
    } finally {
      await lock.query("COMMIT");
      lock.release();
    }
    await vi.waitFor(async () => expect(await rowsOf(id)).toHaveLength(1), WAIT);
    await settle();
    run(30_000);
    expect(await recorded(id)).toMatchObject([{ outcome: "missed" }]);
    expect(await rowsOf(id)).toEqual([]);
  });

  test("server dinyalakan lagi: panggilan yang tertinggal diakhiri", async () => {
    const ringing = await pair();
    await started(ringing.caller, ringing.id);
    const talking = await pair();
    await answer(talking.first, await started(talking.caller, talking.id));

    const run = catchTimers();
    const restarted = buildApp({
      checks: { database: async () => {}, redis: async () => {} },
      auth: { db: database.db, redis, jwtSecret: secret, sendOtp: () => {}, storage },
    });
    try {
      await restarted.ready();
      run(45_000);
      expect(await recorded(ringing.id)).toMatchObject([{ outcome: "missed" }]);
      expect(await rowsOf(talking.id)).toHaveLength(1);
      run(30_000);
      expect(await recorded(talking.id)).toMatchObject([{ outcome: "answered" }]);
      expect(await rowsOf(ringing.id)).toEqual([]);
      expect(await rowsOf(talking.id)).toEqual([]);
    } finally {
      await restarted.close();
    }
  });

  test("expireCall hanya untuk yang masih berdering; dropCall untuk keduanya", async () => {
    const { id, caller, first } = await pair();
    const callId = await started(caller, id);
    await answer(first, callId);
    expect(await expireCall(database.db, callId)).toBeUndefined();
    const dropped = await dropCall(database.db, callId);
    expect(dropped?.outcome).toBe("answered");
    expect(dropped?.saved.message.kind).toBe("call");
    expect(await dropCall(database.db, callId)).toBeUndefined();

    const next = await started(caller, id);
    expect((await expireCall(database.db, next))?.outcome).toBe("missed");
    expect(await expireCall(database.db, next)).toBeUndefined();
    expect(await rowsOf(id)).toEqual([]);
  });

  test("lamanya dihitung sejak diangkat", async () => {
    const { id, caller, first } = await pair();
    const callId = await started(caller, id);
    await answer(first, callId);
    await database.db
      .update(calls)
      .set({ answeredAt: new Date(Date.now() - 90_000) })
      .where(eq(calls.id, callId));
    const dropped = await dropCall(database.db, callId);
    const { seconds } = callRecordSchema.parse(JSON.parse(dropped?.saved.message.payload ?? ""));
    expect(seconds).toBeGreaterThanOrEqual(89);
    expect(seconds).toBeLessThanOrEqual(92);
  });

  test("catatan panggilan tidak bisa dituju, dan klien tidak bisa membuatnya", async () => {
    const { id, caller } = await pair();
    const callId = await started(caller, id);
    caller.emit("call:end", callId);
    await recorded(id);
    const [record] = await messagesIn(id);
    const send = async (extra: object) =>
      sendReplySchema.parse(
        await caller.timeout(3000).emitWithAck("message:send", {
          id: uuidv7(),
          conversationId: id,
          kind: "text",
          enc: 0,
          payload: "halo",
          ...extra,
        }),
      );
    for (const extra of [
      { targetId: record?.id },
      { targetId: record?.id, kind: "edit" },
      { targetId: record?.id, kind: "delete", payload: "" },
      { kind: "call", payload: '{"kind":"voice","outcome":"missed","seconds":0}' },
    ]) {
      expect(await send(extra)).toMatchObject(failed("invalid_request"));
    }
    expect(await messagesIn(id)).toEqual([record]);
  });

  describe("notifikasi", () => {
    const subscribe = async (session: Login) => {
      const token = `fcm:APA91b-${randomUUID()}`;
      const response = await call("PUT", "/v1/push", session.accessToken, {
        type: "android",
        token,
      });
      expect(response.statusCode).toBe(204);
      return token;
    };
    const statesOf = (token: string) =>
      sends.filter((item) => item.token === token).map((item) => item.notice.call?.state);
    const sentStates = (token: string, states: string[]) =>
      vi.waitFor(() => expect(statesOf(token)).toEqual(states), WAIT);

    /** `b` punya perangkat terlihat, tidak terlihat, dan tidak tersambung. */
    const setup = async () => {
      const a = await login("web");
      const b = await login("android");
      const hidden = await login("android", b.phone);
      const away = await login("android", b.phone);
      const own = await login("android", a.phone);
      const { id } = await openChat(a.accessToken, b.user.id);
      const tokens = {
        seen: await subscribe(b),
        hidden: await subscribe(hidden),
        away: await subscribe(away),
        own: await subscribe(own),
      };
      const caller = await connect(a);
      const seen = await connect(b, true);
      await connect(hidden, false);
      return { a, b, id, caller, seen, tokens };
    };

    test("berdering ke yang tidak terlihat; setelah diangkat, over ke yang lain", async () => {
      const { a, id, caller, seen, tokens } = await setup();
      const callId = await started(caller, id, "video");
      await sentStates(tokens.hidden, ["ringing"]);
      await sentStates(tokens.away, ["ringing"]);
      expect(sends[0]?.notice).toStrictEqual({
        conversationId: id,
        title: a.phone,
        call: { id: callId, kind: "video", state: "ringing" },
      });
      await settle();
      expect(statesOf(tokens.seen)).toEqual([]);

      await answer(seen, callId);
      await sentStates(tokens.hidden, ["ringing", "over"]);
      await sentStates(tokens.away, ["ringing", "over"]);
      caller.emit("call:end", callId);
      await recorded(id);
      expect(statesOf(tokens.hidden)).toEqual(["ringing", "over"]);
      expect(statesOf(tokens.seen)).toEqual([]);
      expect(statesOf(tokens.own)).toEqual([]);
    });

    test.each([
      ["diangkat di perangkat lain", true, ["over"]],
      ["dibiarkan", false, ["ringing"]],
    ])("tidak membalas lalu %s", async (_name, isAnswered, states) => {
      const a = await login("web");
      const b = await login("android");
      const silent = await login("android", b.phone);
      const { id } = await openChat(a.accessToken, b.user.id);
      const token = await subscribe(silent);
      const caller = await connect(a);
      const first = await connect(b);
      const mute = await connect(silent, null);
      const callId = await started(caller, id);
      await waitFor(first, "call:incoming");
      await waitFor(mute, "call:incoming");
      if (isAnswered) await answer(first, callId);
      // Lewat dari batas 1,5 detik menunggu balasan.
      await new Promise((resolve) => setTimeout(resolve, 2000));
      expect(statesOf(token)).toEqual(states);
    });

    test("tak terjawab: missed ke yang tidak terlihat", async () => {
      const { id, caller, tokens } = await setup();
      const callId = await started(caller, id);
      await sentStates(tokens.hidden, ["ringing"]);
      caller.emit("call:end", callId);
      await sentStates(tokens.hidden, ["ringing", "missed"]);
      await sentStates(tokens.away, ["ringing", "missed"]);
      await settle();
      expect(statesOf(tokens.seen)).toEqual([]);
      expect(statesOf(tokens.own)).toEqual([]);
    });

    test("ditolak: over ke semua perangkat penerima, juga yang terlihat", async () => {
      const { id, caller, seen, tokens } = await setup();
      const callId = await started(caller, id);
      await sentStates(tokens.hidden, ["ringing"]);
      seen.emit("call:end", callId);
      await sentStates(tokens.hidden, ["ringing", "over"]);
      await sentStates(tokens.seen, ["over"]);
      expect(statesOf(tokens.own)).toEqual([]);
    });

    test("sedang sibuk: missed", async () => {
      const { b, id, caller, tokens } = await setup();
      await started(caller, id);
      await sentStates(tokens.away, ["ringing"]);
      const third = await stranger(b);
      await start(third.socket, third.id);
      await sentStates(tokens.away, ["ringing", "missed"]);
      expect(sends.at(-1)?.notice.conversationId).toBe(third.id);
    });

    test("kabar akhir memakai ID panggilan yang sama dengan saat berdering", async () => {
      const { id, caller, tokens } = await setup();
      const callId = await started(caller, id);
      await sentStates(tokens.away, ["ringing"]);
      caller.emit("call:end", callId);
      await sentStates(tokens.away, ["ringing", "missed"]);
      const ids = sends.filter((item) => item.token === tokens.away).map((s) => s.notice.call?.id);
      expect(ids).toEqual([callId, callId]);
    });
  });
});
