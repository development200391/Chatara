import type { AddressInfo } from "node:net";
import {
  conversationSchema,
  type Presence,
  presenceSchema,
  privacySchema,
  sendReplySchema,
  type Typing,
} from "@chatara/shared";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import {
  app,
  call,
  expectError,
  hasServices,
  login,
  openChat,
  redis,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

/** Waktu untuk kiriman yang seharusnya tidak ada. Juga lebih lama dari jeda `typing` di server. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 600));
const WAIT = { timeout: 3000, interval: 10 };

describe.skipIf(!hasServices)("online dan sedang mengetik", () => {
  useLogin();

  let url = "";
  const open: Socket[] = [];
  const inboxes = new Map<Socket, { presence: Presence[]; typing: Typing[] }>();
  beforeAll(async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    for (const socket of open.splice(0)) socket.close();
    inboxes.clear();
  });

  const connect = async (session: Login) => {
    const socket = io(url, {
      auth: { token: session.accessToken },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    const inbox = { presence: [] as Presence[], typing: [] as Typing[] };
    inboxes.set(socket, inbox);
    socket.on("presence", (value) => inbox.presence.push(presenceSchema.parse(value)));
    socket.on("typing", (value: Typing) => inbox.typing.push(value));
    socket.on("message:new", (_message, reply) => reply({ visible: false }));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return socket;
  };
  const got = (socket: Socket) => inboxes.get(socket) as { presence: Presence[]; typing: Typing[] };
  /** Menunggu kabar datang, lalu mengosongkan kotaknya. */
  const take = async <Kind extends "presence" | "typing">(socket: Socket, kind: Kind) => {
    await vi.waitFor(() => expect(got(socket)[kind]).not.toEqual([]), WAIT);
    return got(socket)[kind].splice(0);
  };
  const nothing = async (...sockets: Socket[]) => {
    await settle();
    for (const socket of sockets) expect(got(socket)).toEqual({ presence: [], typing: [] });
  };
  const send = async (socket: Socket, conversationId: string) => {
    const input = { id: uuidv7(), conversationId, kind: "text", enc: 0, payload: "halo" };
    const reply = await socket.timeout(5000).emitWithAck("message:send", input);
    expect(sendReplySchema.parse(reply).ok).toBe(true);
  };
  const watch = (socket: Socket, who: Login | null) =>
    socket.emit("presence:watch", who?.user.id ?? null);
  const seen = (who: Login) => redis.get(`seen:${who.user.id}`);
  const status = (who: Login, isOnline: boolean) => ({
    userId: who.user.id,
    isOnline,
    lastSeenAt: expect.any(String),
  });
  const unknown = (who: Login) => ({ userId: who.user.id, isOnline: false, lastSeenAt: null });
  const setShown = async (who: Login, showsActivity: boolean) => {
    const response = await call("PATCH", "/v1/me/privacy", who.accessToken, { showsActivity });
    expect(response.statusCode, response.body).toBe(200);
    expect(privacySchema.parse(response.json())).toEqual({ showsActivity });
  };

  /** `a` dan `b` sudah saling berkirim pesan. */
  const friends = async () => {
    const [a, b] = [await login(), await login()];
    const { id } = await openChat(a.accessToken, b.user.id);
    const [sa, sb] = [await connect(a), await connect(b)];
    await send(sa, id);
    await send(sb, id);
    return { a, b, id, sa, sb };
  };
  /** `a` admin, `b` dan `c` anggota. */
  const group = async () => {
    const [a, b, c] = [await login(), await login(), await login()];
    const response = await call("POST", "/v1/conversations", a.accessToken, {
      type: "group",
      id: uuidv7(),
      title: "Arisan",
      memberIds: [b.user.id, c.user.id],
    });
    const { id } = conversationSchema.parse(response.json());
    return { a, b, c, id };
  };

  test("orang asing, chat tanpa balasan, dan teman segrup tidak mendapat presence", async () => {
    const { a, b, c, id } = await group();
    const [sa, sb, sc] = [await connect(a), await connect(b), await connect(c)];
    await send(sb, id);
    sb.emit("presence:active", true);
    const stranger = await connect(await login());
    const chat = await openChat(a.accessToken, b.user.id);
    await send(sa, chat.id);

    watch(stranger, b);
    watch(sc, b);
    // `b` belum membalas `a`.
    watch(sa, b);
    await nothing(stranger, sc);
    expect(got(sa).presence).toEqual([]);

    await send(sb, chat.id);
    watch(sa, b);
    expect(await take(sa, "presence")).toEqual([status(b, true)]);
    // Yang membalas boleh dilihat; yang dilihat tidak harus sedang membuka apa pun.
    watch(sb, a);
    expect(await take(sb, "presence")).toEqual([
      { userId: a.user.id, isOnline: false, lastSeenAt: null },
    ]);
  });

  test("aktif, tidak aktif, dan putus dikabarkan dengan lastSeenAt", async () => {
    const { b, sa, sb } = await friends();
    watch(sa, b);
    expect(await take(sa, "presence")).toEqual([unknown(b)]);

    sb.emit("presence:active", true);
    expect(await take(sa, "presence")).toEqual([status(b, true)]);
    sb.emit("presence:active", true);
    await nothing(sa);
    sb.emit("presence:active", false);
    expect(await take(sa, "presence")).toEqual([status(b, false)]);

    sb.emit("presence:active", true);
    await take(sa, "presence");
    const before = await seen(b);
    sb.close();
    const [last] = (await take(sa, "presence")) as Presence[];
    expect(last).toEqual(status(b, false));
    expect(Date.parse(last?.lastSeenAt as string)).toBeGreaterThanOrEqual(
      Date.parse(before as string),
    );
  });

  test("dua perangkat: tetap online selama salah satunya aktif", async () => {
    const { b, sa, sb } = await friends();
    const other = await connect(await login("web", b.phone));
    watch(sa, b);
    await take(sa, "presence");
    sb.emit("presence:active", true);
    await take(sa, "presence");
    other.emit("presence:active", true);
    await take(sa, "presence");

    sb.close();
    expect(await take(sa, "presence")).toEqual([status(b, true)]);
    other.emit("presence:active", false);
    expect(await take(sa, "presence")).toEqual([status(b, false)]);
  });

  test("pindah watch ke orang lain atau null menghentikan kabar sebelumnya", async () => {
    const { a, b, sa, sb } = await friends();
    const c = await login();
    const { id } = await openChat(a.accessToken, c.user.id);
    const sc = await connect(c);
    await send(sc, id);

    watch(sa, b);
    await take(sa, "presence");
    watch(sa, c);
    expect(await take(sa, "presence")).toEqual([unknown(c)]);
    sb.emit("presence:active", true);
    await nothing(sa);
    sc.emit("presence:active", true);
    expect(await take(sa, "presence")).toEqual([status(c, true)]);

    watch(sa, null);
    await settle();
    sc.emit("presence:active", false);
    await nothing(sa);
  });

  test("typing: semua anggota lain menerima, pengirimnya tidak", async () => {
    const { a, b, c, id } = await group();
    const [sa, sb, sc] = [await connect(a), await connect(b), await connect(c)];
    const stranger = await connect(await login());
    const typing = { conversationId: id, userId: a.user.id };

    sa.emit("typing", id);
    expect(await take(sb, "typing")).toEqual([typing]);
    expect(await take(sc, "typing")).toEqual([typing]);
    await nothing(sa, stranger);
  });

  test("typing: bukan anggota dan yang sudah keluar tidak mengirim atau menerima", async () => {
    const { a, b, c, id } = await group();
    const [sa, sb, sc] = [await connect(a), await connect(b), await connect(c)];
    const stranger = await connect(await login());
    const url = `/v1/conversations/${id}/members/${c.user.id}`;
    expect((await call("DELETE", url, c.accessToken)).statusCode).toBeLessThan(300);

    stranger.emit("typing", id);
    sc.emit("typing", id);
    await nothing(sa, sb, sc, stranger);
    sa.emit("typing", id);
    await take(sb, "typing");
    await nothing(sc, stranger);
  });

  test("typing tanpa tujuan tidak disiarkan ke siapa pun", async () => {
    const [a, b] = [await login(), await login()];
    const { id } = await openChat(a.accessToken, b.user.id);
    const [sa, sb] = [await connect(a), await connect(b)];
    const stranger = await connect(await login());
    await setShown(b, false);

    sa.emit("typing", id);
    stranger.emit("typing", uuidv7());
    await nothing(sa, sb, stranger);
  });

  test("privasi: bawaan true, tersimpan; data salah 400, tanpa login 401", async () => {
    const a = await login();
    const read = async () => (await call("GET", "/v1/me/privacy", a.accessToken)).json() as unknown;
    expect(await read()).toEqual({ showsActivity: true });
    await setShown(a, false);
    expect(await read()).toEqual({ showsActivity: false });

    for (const body of [{}, { showsActivity: "ya" }, { showsActivity: null }]) {
      expectError(
        await call("PATCH", "/v1/me/privacy", a.accessToken, body),
        400,
        "invalid_request",
      );
    }
    expect(await read()).toEqual({ showsActivity: false });
    expectError(await call("GET", "/v1/me/privacy"), 401, "unauthorized");
    const body = { showsActivity: true };
    expectError(await call("PATCH", "/v1/me/privacy", undefined, body), 401, "unauthorized");
  });

  test("disembunyikan: kabar berhenti ke dua arah, lalu normal lagi", async () => {
    const { a, b, id, sa, sb } = await friends();
    sb.emit("presence:active", true);
    // Kalau watch mendahului, kabarnya datang dua kali.
    await settle();
    watch(sa, b);
    expect(await take(sa, "presence")).toEqual([status(b, true)]);
    watch(sb, a);
    await take(sb, "presence");

    await setShown(b, false);
    expect(await take(sa, "presence")).toEqual([unknown(b)]);
    // Perangkat `b` sendiri berhenti melihat `a`.
    expect(await take(sb, "presence")).toEqual([unknown(a)]);
    sb.emit("presence:active", false);
    sa.emit("presence:active", true);
    await nothing(sa, sb);

    watch(sa, b);
    watch(sb, a);
    sa.emit("typing", id);
    sb.emit("typing", id);
    await nothing(sa, sb);

    await setShown(b, true);
    watch(sa, b);
    expect(await take(sa, "presence")).toEqual([status(b, false)]);
    watch(sb, a);
    expect(await take(sb, "presence")).toEqual([status(a, true)]);
    sb.emit("presence:active", true);
    expect(await take(sa, "presence")).toEqual([status(b, true)]);
    sa.emit("typing", id);
    expect(await take(sb, "typing")).toEqual([{ conversationId: id, userId: a.user.id }]);
    sb.emit("typing", id);
    expect(await take(sa, "typing")).toEqual([{ conversationId: id, userId: b.user.id }]);
  });

  test("data salah bentuk tidak memutus sambungan", async () => {
    const { b, sa } = await friends();
    for (const input of ["abc", "", 1, {}, [], undefined]) {
      sa.emit("presence:active", input);
      sa.emit("presence:watch", input);
      sa.emit("typing", input);
    }
    sa.emit("presence:active", null);
    sa.emit("typing", null);
    sa.emit("presence:active");
    sa.emit("presence:watch");
    sa.emit("typing");
    await nothing(sa);
    watch(sa, b);
    await take(sa, "presence");
    expect(sa.connected).toBe(true);
  });
});
