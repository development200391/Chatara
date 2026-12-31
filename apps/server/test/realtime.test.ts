import type { AddressInfo } from "node:net";
import { type Message, messagePageSchema, messageSchema, sendReplySchema } from "@chatara/shared";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../src/app.ts";
import { messages } from "../src/db/schema.ts";
import {
  app,
  call,
  database,
  hasServices,
  lastSeqOf,
  login,
  messagesIn,
  newMessage,
  newPhone,
  openChat,
  post,
  redis,
  secret,
  storage,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

const within = <T>(promise: Promise<T>, what: string, ms = 3000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`tidak datang: ${what}`)), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });

describe.skipIf(!hasServices)("Socket.IO chat", () => {
  useLogin();

  let url = "";
  const open: Socket[] = [];
  const inboxes = new Map<Socket, Message[]>();
  beforeAll(async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    for (const socket of open.splice(0)) socket.close();
    inboxes.clear();
  });

  const client = (auth: object, target = url) => {
    const socket = io(target, {
      auth: { ...auth },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    const inbox: Message[] = [];
    inboxes.set(socket, inbox);
    socket.on("message:new", (message: Message) => inbox.push(message));
    return socket;
  };
  const connect = async (session: Login, target = url) => {
    const socket = client({ token: session.accessToken }, target);
    await within(
      new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("connect_error", reject);
      }),
      "connect",
    );
    return socket;
  };
  /** Pesan berikutnya untuk socket ini, sesuai urutan datang. */
  const next = async (socket: Socket) => {
    const inbox = inboxes.get(socket) as Message[];
    if (!inbox.length) await within(once2(socket, "message:new"), "message:new");
    return messageSchema.parse(inbox.shift());
  };
  const once2 = (socket: Socket, event: string) =>
    new Promise<unknown>((resolve) => socket.once(event, resolve));

  const draft = (conversationId: string, payload = "halo", id = uuidv7()) =>
    newMessage(conversationId, { id, payload });
  const send = async (socket: Socket, input: unknown) =>
    sendReplySchema.parse(await socket.timeout(5000).emitWithAck("message:send", input));
  const sent = async (socket: Socket, input: unknown) => {
    const reply = await send(socket, input);
    if (!reply.ok) throw new Error(`gagal: ${reply.error}`);
    return reply;
  };
  const failed = async (socket: Socket, input: unknown) => {
    const reply = await send(socket, input);
    if (reply.ok) throw new Error(`seharusnya gagal, dapat seq ${reply.seq}`);
    return reply;
  };
  const chat = async () => {
    const a = await login();
    const b = await login();
    const { id } = await openChat(a.accessToken, b.user.id);
    return { a, b, id };
  };

  test("token sah tersambung; yang lain unauthorized", async () => {
    const a = await login();
    await connect(a);
    const gone = await login();
    expect(
      (await call("DELETE", `/v1/devices/${gone.deviceId}`, gone.accessToken)).statusCode,
    ).toBe(204);
    const expired = await new SignJWT({ did: a.deviceId })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(a.user.id)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(secret));
    for (const auth of [
      {},
      { token: "sampah" },
      { token: 1 },
      { token: expired },
      { token: gone.accessToken },
    ]) {
      const socket = client(auth);
      const error = (await within(once2(socket, "connect_error"), "connect_error")) as Error;
      expect(error.message).toBe("unauthorized");
      expect(socket.connected).toBe(false);
    }
  });

  test("kirim: ack, seq naik, sampai ke yang berhak saja", async () => {
    const { a, b, id } = await chat();
    const a2 = await login("desktop", a.phone);
    const c = await login();
    const d = await login();
    const other = await openChat(d.accessToken, c.user.id);
    const [sa, sa2, sb, sb2, sc, sd] = [
      await connect(a),
      await connect(a2),
      await connect(b),
      await connect(await login("web", b.phone)),
      await connect(c),
      await connect(d),
    ];
    const input = await draft(id);
    const reply = await sent(sa, input);
    expect(reply.seq).toBe(1);
    for (const socket of [sa2, sb, sb2]) {
      expect(await next(socket)).toEqual({
        ...input,
        // Hanya untuk diperiksa server, tidak ikut disiarkan.
        roster: undefined,
        seq: 1,
        targetId: null,
        senderId: a.user.id,
        createdAt: reply.createdAt,
      });
    }
    const marker = await draft(id, "penanda");
    expect((await sent(sb, marker)).seq).toBe(2);
    // Yang pertama diterima pengirim harus penanda, bukan pesannya sendiri.
    expect((await next(sa)).id).toBe(marker.id);
    const own = await draft(other.id, "penanda lain");
    await sent(sd, own);
    expect((await next(sc)).id).toBe(own.id);
  });

  test("id sama dikirim dua kali dan 10 kali paralel: satu baris, seq sama", async () => {
    const { a, b, id } = await chat();
    const sa = await connect(a);
    const sb = await connect(b);
    const first = await draft(id);
    expect((await sent(sa, first)).seq).toBe((await sent(sa, first)).seq);
    const second = await draft(id);
    const replies = await Promise.all(Array.from({ length: 10 }, () => sent(sa, second)));
    expect(new Set(replies.map((r) => r.seq))).toEqual(new Set([2]));
    expect((await sent(sb, await draft(id))).seq).toBe(3);
    expect(await messagesIn(id)).toHaveLength(3);
  });

  test("kirim ulang dengan conversationId huruf besar: seq sama", async () => {
    const { a, id } = await chat();
    const sa = await connect(a);
    const input = await draft(id);
    await sent(sa, input);
    const again = await send(sa, { ...input, conversationId: id.toUpperCase() });
    expect(again).toMatchObject({ ok: true, seq: 1 });
  });

  test("20 + 20 paralel: seq 1..40, urutan sama di kedua sisi", async () => {
    const { a, b, id } = await chat();
    const sockets = [await connect(a), await connect(b)];
    const replies = await Promise.all(
      sockets.flatMap((socket) =>
        Array.from({ length: 20 }, async () => sent(socket, await draft(id))),
      ),
    );
    const all = Array.from({ length: 40 }, (_, i) => i + 1);
    expect(replies.map((r) => r.seq).sort((x, y) => x - y)).toEqual(all);
    const [viewA, viewB] = await Promise.all(
      [a, b].map(async (s) =>
        messagePageSchema.parse(
          (await call("GET", `/v1/conversations/${id}/messages?after=0`, s.accessToken)).json(),
        ),
      ),
    );
    expect(viewA?.messages.map((m) => m.seq)).toEqual(all);
    expect(viewB).toEqual(viewA);
  });

  test("id milik percakapan atau pengirim lain: invalid_request tanpa bocoran", async () => {
    const { a, b, id } = await chat();
    const c = await login();
    const other = await openChat(a.accessToken, c.user.id);
    const sa = await connect(a);
    const sb = await connect(b);
    const input = await draft(id, "rahasia-sekali");
    await sent(sa, input);
    for (const reply of [
      await failed(sa, { ...input, conversationId: other.id }),
      await failed(sb, input),
    ]) {
      expect(reply.error).toBe("invalid_request");
      expect(Object.keys(reply).sort()).toEqual(["error", "message", "ok"]);
      expect(JSON.stringify(reply)).not.toContain("rahasia-sekali");
    }
    expect(await messagesIn(other.id)).toHaveLength(0);
    expect(await lastSeqOf(id)).toBe(1);
  });

  test("id sama serentak di dua percakapan: satu berhasil, lainnya invalid_request", async () => {
    const one = await chat();
    const two = await chat();
    const s1 = await connect(one.a);
    const s2 = await connect(two.a);
    for (let i = 0; i < 10; i++) {
      const messageId = uuidv7();
      // Dibuat dulu, supaya keduanya tetap terkirim serentak.
      const first = await draft(one.id, "x", messageId);
      const second = await draft(two.id, "x", messageId);
      const replies = await Promise.all([send(s1, first), send(s2, second)]);
      expect(replies.map((r) => (r.ok ? "ok" : r.error)).sort()).toEqual(["invalid_request", "ok"]);
    }
  });

  test("bukan anggota: not_found, tidak tersimpan", async () => {
    const { a, id } = await chat();
    const c = await login();
    const sc = await connect(c);
    expect((await failed(sc, await draft(id))).error).toBe("not_found");
    expect((await failed(sc, await draft(uuidv7()))).error).toBe("not_found");
    expect(await messagesIn(id)).toHaveLength(0);
    expect(await lastSeqOf(id)).toBe(0);
    expect((await sent(await connect(a), await draft(id))).seq).toBe(1);
  });

  test("data rusak: invalid_request dan server tetap hidup", async () => {
    const { a, id } = await chat();
    const sa = await connect(a);
    const good = await draft(id);
    const bad: unknown[] = [
      { ...good, id: crypto.randomUUID() },
      { ...good, id: "abc" },
      { ...good, conversationId: "abc" },
      { ...good, payload: "" },
      { ...good, payload: "x".repeat(32_769) },
      { ...good, payload: "a\0b" },
      { ...good, payload: 5 },
      { ...good, enc: 0 },
      { ...good, roster: undefined },
      { ...good, roster: "x".repeat(65) },
      { ...good, kind: "image" },
      {},
      null,
      "teks",
      [],
    ];
    for (const input of bad) {
      expect((await failed(sa, input)).error, JSON.stringify(input)?.slice(0, 80)).toBe(
        "invalid_request",
      );
    }
    sa.emit("message:send");
    sa.emit("message:send", good);
    sa.emit("message:send", null);
    sa.emit("message:send", good, "bukan fungsi");
    expect((await sent(sa, { ...good, payload: "x".repeat(32_768) })).seq).toBe(1);
    expect(await messagesIn(id)).toHaveLength(1);
  });

  test("event tanpa data diabaikan, dan sambungannya tetap bisa dipakai", async () => {
    const { a, id } = await chat();
    const sa = await connect(a);
    sa.emit("message:send");
    sa.emit("message:send", () => {});
    expect((await sent(sa, await draft(id))).seq).toBe(1);
  });

  test("payload disimpan dan dikirim persis sama", async () => {
    const { a, b, id } = await chat();
    const sa = await connect(a);
    const sb = await connect(b);
    const payload = ` 😀👨‍👩‍👧 "kutip" 'satu' \\ \n\r\n\t مرحبا بالعالم é é {"a":1} `;
    const input = await draft(id, payload);
    await sent(sa, input);
    expect((await next(sb)).payload).toBe(payload);
    const [row] = await database.db.select().from(messages).where(eq(messages.id, input.id));
    expect(Buffer.from(row?.payload ?? "").equals(Buffer.from(payload))).toBe(true);
    const page = await call("GET", `/v1/conversations/${id}/messages`, b.accessToken);
    expect(messagePageSchema.parse(page.json()).messages[0]?.payload).toBe(payload);
  });

  test("keluarkan perangkat dan logout: hanya socket itu yang putus", async () => {
    const phone = newPhone();
    const one = await login("android", phone);
    const two = await login("desktop", phone);
    const three = await login("android", phone);
    const [s1, s2, s3] = [await connect(one), await connect(two), await connect(three)];

    let dropped = within(once2(s2, "disconnect"), "disconnect");
    expect((await call("DELETE", `/v1/devices/${two.deviceId}`, one.accessToken)).statusCode).toBe(
      204,
    );
    await dropped;
    expect([s1.connected, s3.connected]).toEqual([true, true]);

    dropped = within(once2(s3, "disconnect"), "disconnect");
    expect((await post("logout", { refreshToken: three.token })).statusCode).toBe(204);
    await dropped;
    // Ack membuktikan socket pertama masih dilayani.
    expect((await failed(s1, null)).error).toBe("invalid_request");
    expect(s1.connected).toBe(true);
  });

  test("app.close cepat walau ada socket", async () => {
    const own = buildApp({
      checks: { database: async () => {}, redis: async () => {} },
      auth: { db: database.db, redis, jwtSecret: secret, sendOtp: () => {}, storage },
    });
    await own.listen({ port: 0, host: "127.0.0.1" });
    const target = `http://127.0.0.1:${(own.server.address() as AddressInfo).port}`;
    const a = await login();
    const sockets = [await connect(a, target), await connect(a, target)];
    const dropped = Promise.all(sockets.map((s) => within(once2(s, "disconnect"), "disconnect")));
    await within(own.close(), "close", 2000);
    await dropped;
  });
});
