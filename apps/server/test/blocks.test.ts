import type { AddressInfo } from "node:net";
import {
  type Conversation,
  conversationListSchema,
  conversationSchema,
  type Message,
  messagePageSchema,
  type Presence,
  sendReplySchema,
  type Typing,
} from "@chatara/shared";
import { eq } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { reports } from "../src/db/schema.ts";
import {
  app,
  call,
  database,
  expectError,
  hasServices,
  login,
  messagesIn,
  openChat,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;
type Update = { conversation: Conversation; messages: Message[] };
type Inbox = { presence: Presence[]; typing: Typing[]; updates: Update[]; messages: Message[] };

/** Waktu untuk kiriman yang seharusnya tidak ada. Juga lebih lama dari jeda `typing` di server. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 600));
const WAIT = { timeout: 3000, interval: 10 };

describe.skipIf(!hasServices)("blokir dan laporkan", () => {
  useLogin();

  let url = "";
  const open: Socket[] = [];
  const inboxes = new Map<Socket, Inbox>();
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
    const inbox: Inbox = { presence: [], typing: [], updates: [], messages: [] };
    inboxes.set(socket, inbox);
    socket.on("presence", (value: Presence) => inbox.presence.push(value));
    socket.on("typing", (value: Typing) => inbox.typing.push(value));
    socket.on("conversation:updated", (value: Update) => inbox.updates.push(value));
    socket.on("message:new", (value: Message, reply) => {
      inbox.messages.push(value);
      reply({ visible: true });
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return socket;
  };
  const got = (socket: Socket) => inboxes.get(socket) as Inbox;
  /** Menunggu kabar datang, lalu mengosongkan kotaknya. */
  const take = async <Kind extends keyof Inbox>(socket: Socket, kind: Kind) => {
    await vi.waitFor(() => expect(got(socket)[kind]).not.toEqual([]), WAIT);
    return got(socket)[kind].splice(0) as Inbox[Kind];
  };

  const draft = (conversationId: string, extra: object = {}) => ({
    id: uuidv7(),
    conversationId,
    kind: "text",
    enc: 0,
    payload: "halo",
    ...extra,
  });
  const send = async (socket: Socket, input: object) =>
    sendReplySchema.parse(await socket.timeout(5000).emitWithAck("message:send", input));
  const sent = async (socket: Socket, conversationId: string, extra: object = {}) => {
    const input = draft(conversationId, extra);
    const reply = await send(socket, input);
    expect(reply).toMatchObject({ ok: true });
    return input;
  };
  const forbidden = async (socket: Socket, conversationId: string, extra: object = {}) =>
    expect(await send(socket, draft(conversationId, extra))).toMatchObject({
      ok: false,
      error: "forbidden",
    });

  const change = async (method: "PUT" | "DELETE", by: Login, who: Login) => {
    const response = await call(method, `/v1/blocks/${who.user.id}`, by.accessToken);
    expect(response.statusCode, response.body).toBe(200);
    return conversationSchema.parse(response.json());
  };
  const block = (by: Login, who: Login) => change("PUT", by, who);
  const unblock = (by: Login, who: Login) => change("DELETE", by, who);
  const find = async (by: Login, id: string) => {
    const response = await call("GET", "/v1/conversations", by.accessToken);
    return conversationListSchema.parse(response.json()).find((each) => each.id === id);
  };

  const create = (by: Login, ...others: Login[]) =>
    call("POST", "/v1/conversations", by.accessToken, {
      type: "group",
      id: uuidv7(),
      title: "Arisan",
      memberIds: others.map((other) => other.user.id),
    });
  const add = (by: Login, id: string, ...others: Login[]) =>
    call("POST", `/v1/conversations/${id}/members`, by.accessToken, {
      userIds: others.map((other) => other.user.id),
    });
  const leave = async (who: Login, id: string) => {
    const path = `/v1/conversations/${id}/members/${who.user.id}`;
    expect((await call("DELETE", path, who.accessToken)).statusCode).toBeLessThan(300);
  };
  const idsOf = (conversation: Conversation) =>
    conversation.members.map((member) => member.id).sort();
  const sortedIds = (...people: Login[]) => people.map((each) => each.user.id).sort();

  /** `a` dan `b` sudah saling berkirim pesan. */
  const friends = async () => {
    const [a, b] = [await login(), await login()];
    const { id } = await openChat(a.accessToken, b.user.id);
    const [sa, sb] = [await connect(a), await connect(b)];
    const fromA = await sent(sa, id);
    const fromB = await sent(sb, id);
    return { a, b, id, sa, sb, fromA, fromB };
  };

  test("blokir dan buka: menjawab chat 1-on-1, dibuat kalau belum ada, boleh diulang", async () => {
    const [a, b] = [await login(), await login()];
    const blocked = await block(a, b);
    expect(blocked).toMatchObject({ type: "direct", isBlocked: true });
    expect(idsOf(blocked)).toEqual(sortedIds(a, b));
    expect(await block(a, b)).toEqual(blocked);
    expect((await openChat(a.accessToken, b.user.id)).isBlocked).toBe(true);
    for (let i = 0; i < 2; i++) {
      expect(await unblock(a, b)).toEqual({ ...blocked, isBlocked: false });
    }
  });

  test("diri sendiri 400, orang yang tidak ada 404, tanpa login 401", async () => {
    const a = await login();
    for (const method of ["PUT", "DELETE"] as const) {
      const at = (id: string, token?: string) => call(method, `/v1/blocks/${id}`, token);
      expectError(await at(a.user.id, a.accessToken), 400, "invalid_request");
      expectError(await at(uuidv7(), a.accessToken), 404, "not_found");
      expectError(await at(a.user.id), 401, "unauthorized");
    }
  });

  test("isBlocked hanya true untuk yang memblokir; grup selalu false", async () => {
    const { a, b, id } = await friends();
    const group = conversationSchema.parse((await create(a, b)).json());
    await block(a, b);
    expect((await find(a, id))?.isBlocked).toBe(true);
    expect((await find(b, id))?.isBlocked).toBe(false);
    expect((await find(a, group.id))?.isBlocked).toBe(false);
    expect((await find(b, group.id))?.isBlocked).toBe(false);
  });

  test.each(["a", "b"])(
    "diblokir oleh %s: keduanya ditolak, tidak ada yang tersimpan",
    async (by) => {
      const { a, b, id, sa, sb, fromA, fromB } = await friends();
      const group = conversationSchema.parse((await create(a, b)).json());
      if (by === "a") await block(a, b);
      else await block(b, a);

      for (const [socket, own] of [
        [sa, fromA],
        [sb, fromB],
      ] as const) {
        await forbidden(socket, id);
        await forbidden(socket, id, { kind: "edit", targetId: own.id });
        await forbidden(socket, id, { kind: "delete", targetId: own.id, payload: "" });
        // Yang sudah tersimpan sebelum diblokir tetap dijawab berhasil.
        expect(await send(socket, own)).toMatchObject({ ok: true });
        await sent(socket, group.id);
      }
      expect((await messagesIn(id)).map((each) => each.payload)).toEqual(["halo", "halo"]);

      if (by === "a") await unblock(a, b);
      else await unblock(b, a);
      await sent(sa, id);
      await sent(sb, id);
    },
  );

  test("membuka hanya blokir sendiri", async () => {
    const { a, b, id, sa } = await friends();
    await block(a, b);
    await block(b, a);
    await unblock(a, b);
    await forbidden(sa, id);
    expect((await find(b, id))?.isBlocked).toBe(true);
  });

  test("perangkat lain milik yang memblokir dikabari, yang diblokir tidak", async () => {
    const { a, b, id, sb } = await friends();
    const other = await connect(await login("web", a.phone));
    for (const isBlocked of [true, false]) {
      await (isBlocked ? block(a, b) : unblock(a, b));
      expect(await take(other, "updates")).toMatchObject([
        { conversation: { id, isBlocked }, messages: [] },
      ]);
    }
    await settle();
    expect(got(sb).updates).toEqual([]);
  });

  test("status dan mengetik putus di antara keduanya, lalu kembali", async () => {
    const { a, b, id, sa, sb } = await friends();
    const c = await login();
    const group = conversationSchema.parse((await create(a, b, c)).json());
    const sc = await connect(c);
    const watch = (socket: Socket, who: Login) => socket.emit("presence:watch", who.user.id);
    const unknown = (who: Login) => ({ userId: who.user.id, isOnline: false, lastSeenAt: null });
    sa.emit("presence:active", true);
    sb.emit("presence:active", true);
    await settle();
    watch(sa, b);
    watch(sb, a);
    await take(sa, "presence");
    await take(sb, "presence");

    await block(a, b);
    expect(await take(sa, "presence")).toEqual([unknown(b)]);
    expect(await take(sb, "presence")).toEqual([unknown(a)]);
    sa.emit("presence:active", false);
    sb.emit("presence:active", false);
    watch(sa, b);
    watch(sb, a);
    sa.emit("typing", id);
    sb.emit("typing", id);
    await settle();
    for (const socket of [sa, sb]) {
      expect([got(socket).presence, got(socket).typing]).toEqual([[], []]);
    }

    // Di grup, yang lain tetap menerima.
    sa.emit("typing", group.id);
    expect(await take(sc, "typing")).toEqual([{ conversationId: group.id, userId: a.user.id }]);
    sb.emit("typing", group.id);
    expect(await take(sc, "typing")).toEqual([{ conversationId: group.id, userId: b.user.id }]);
    await settle();
    expect([got(sa).typing, got(sb).typing]).toEqual([[], []]);

    await unblock(a, b);
    watch(sa, b);
    watch(sb, a);
    expect(await take(sa, "presence")).toMatchObject([{ userId: b.user.id }]);
    expect(await take(sb, "presence")).toMatchObject([{ userId: a.user.id }]);
    sa.emit("typing", id);
    expect(await take(sb, "typing")).toEqual([{ conversationId: id, userId: a.user.id }]);
  });

  test("status orang lain yang sedang dilihat tidak ikut terputus", async () => {
    const { a, b, sa } = await friends();
    const c = await login();
    const { id } = await openChat(a.accessToken, c.user.id);
    await sent(await connect(c), id);
    sa.emit("presence:watch", c.user.id);
    await take(sa, "presence");
    await block(a, b);
    await settle();
    expect(got(sa).presence).toEqual([]);
  });

  test.each(["penambah", "yang ditambah"])("grup: blokir dari %s dilewati", async (side) => {
    const [a, b, c] = [await login(), await login(), await login()];
    if (side === "penambah") await block(a, b);
    else await block(b, a);

    const created = await create(a, b, c);
    expect(idsOf(conversationSchema.parse(created.json()))).toEqual(sortedIds(a, c));
    const { id } = conversationSchema.parse(created.json());
    const d = await login();
    const added = await add(a, id, b, d);
    expect(idsOf(conversationSchema.parse(added.json()))).toEqual(sortedIds(a, c, d));

    for (const response of [await create(a, b), await add(a, id, b)]) {
      expectError(response, 404, "not_found");
      expect(response.json()).toMatchObject({
        message: "Orang ini tidak bisa ditambahkan ke grup.",
      });
    }
  });

  const report = (by: Login | undefined, body: object) =>
    call("POST", "/v1/reports", by?.accessToken, body);
  const reportsBy = (by: Login) =>
    database.db.select().from(reports).where(eq(reports.reporterId, by.user.id));

  test("laporan tersimpan; isian salah 400, diri sendiri atau tidak dikenal 404", async () => {
    const [a, b] = [await login(), await login()];
    for (const reason of ["spam", "scam", "harassment", "other"]) {
      const response = await report(a, { userId: b.user.id, reason });
      expect(response.statusCode, response.body).toBe(204);
    }
    for (const body of [
      { userId: b.user.id, reason: "lain" },
      { userId: b.user.id },
      { userId: "abc", reason: "spam" },
      {},
    ]) {
      expectError(await report(a, body), 400, "invalid_request");
    }
    for (const userId of [a.user.id, uuidv7()]) {
      expectError(await report(a, { userId, reason: "spam" }), 404, "not_found");
    }
    expectError(await report(undefined, {}), 401, "unauthorized");
    const rows = await reportsBy(a);
    expect(rows.map((row) => [row.reportedId, row.reason]).sort()).toEqual(
      ["harassment", "other", "scam", "spam"].map((reason) => [b.user.id, reason]),
    );
  });

  test("paling banyak 20 laporan per hari", async () => {
    const [a, b] = [await login(), await login()];
    const body = { userId: b.user.id, reason: "spam" };
    for (let i = 0; i < 20; i++) expect((await report(a, body)).statusCode).toBe(204);
    expectError(await report(a, body), 429, "rate_limited");
    expect(await reportsBy(a)).toHaveLength(20);
  });

  test("pengirim yang masuk lagi tetap menerima isi editannya di perangkat lain", async () => {
    const [a, b] = [await login(), await login()];
    const group = conversationSchema.parse((await create(a, b)).json());
    const sb = await connect(b);
    const old = await sent(sb, group.id);
    await leave(b, group.id);
    expect((await add(a, group.id, b)).statusCode).toBe(200);
    const other = await login("web", b.phone);
    const so = await connect(other);

    const edit = await sent(sb, group.id, { kind: "edit", targetId: old.id, payload: "baru" });
    const [live] = await take(so, "messages");
    expect(live).toMatchObject({ id: edit.id, payload: "baru" });
    const path = `/v1/conversations/${group.id}/messages`;
    const page = messagePageSchema.parse((await call("GET", path, other.accessToken)).json());
    expect(page.messages.find((each) => each.id === edit.id)?.payload).toBe("baru");
  });
});
