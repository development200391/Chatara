import type { AddressInfo } from "node:net";
import {
  conversationListSchema,
  conversationSchema,
  type MemberReceipt,
  sendReplySchema,
} from "@chatara/shared";
import { eq } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { conversationMembers } from "../src/db/schema.ts";
import { app, call, database, hasServices, login, openChat, useLogin, uuidv7 } from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

/** Waktu untuk kiriman yang seharusnya tidak ada. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

describe.skipIf(!hasServices)("centang", () => {
  useLogin();

  let url = "";
  const open: Socket[] = [];
  const inboxes = new Map<Socket, MemberReceipt[]>();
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
    const inbox: MemberReceipt[] = [];
    inboxes.set(socket, inbox);
    socket.on("receipt:new", (receipt: MemberReceipt) => inbox.push(receipt));
    socket.on("message:new", (_message, reply) => reply({ visible: false }));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return socket;
  };
  const got = (socket: Socket) => inboxes.get(socket) as MemberReceipt[];
  /** Menunggu kabar datang, lalu mengosongkan kotaknya. */
  const receive = async (socket: Socket) => {
    await vi.waitFor(() => expect(got(socket)).not.toEqual([]), { timeout: 3000, interval: 10 });
    return got(socket).splice(0);
  };
  const send = async (socket: Socket, conversationId: string, count = 1) => {
    for (let i = 0; i < count; i++) {
      const input = { id: uuidv7(), conversationId, kind: "text", enc: 0, payload: "halo" };
      const reply = await socket.timeout(5000).emitWithAck("message:send", input);
      expect(sendReplySchema.parse(reply).ok).toBe(true);
    }
  };
  const report = (
    socket: Socket,
    conversationId: string,
    type: "delivered" | "read",
    seq: number,
  ) => socket.emit("receipt:send", { conversationId, type, seq });

  /** `[sampai, dibaca]` yang tersimpan untuk orang ini. */
  const stored = async (id: string, who: Login) => {
    const rows = await database.db
      .select()
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, id));
    const row = rows.find((each) => each.userId === who.user.id);
    return row && [row.lastDeliveredSeq, row.lastReadSeq];
  };
  const becomes = (id: string, who: Login, seqs: [number, number]) =>
    vi.waitFor(async () => expect(await stored(id, who)).toEqual(seqs), {
      timeout: 3000,
      interval: 10,
    });

  /** `a` mengirim `count` pesan ke `b`. */
  const direct = async (count = 3) => {
    const a = await login();
    const b = await login();
    const { id } = await openChat(a.accessToken, b.user.id);
    const sa = await connect(a);
    const sb = await connect(b);
    await send(sa, id, count);
    return { a, b, id, sa, sb };
  };
  /** `a` admin, `b` dan `c` anggota. Pesan pertamanya catatan pembuatan grup dari `a`. */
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
  const add = async (by: Login, id: string, who: Login) => {
    const response = await call("POST", `/v1/conversations/${id}/members`, by.accessToken, {
      userIds: [who.user.id],
    });
    expect(response.statusCode, response.body).toBe(200);
  };
  const leave = async (who: Login, id: string) => {
    const url = `/v1/conversations/${id}/members/${who.user.id}`;
    const response = await call("DELETE", url, who.accessToken);
    expect(response.statusCode, response.body).toBeLessThan(300);
  };
  const viewOf = async (who: Login, id: string) => {
    const response = await call("GET", "/v1/conversations", who.accessToken);
    return conversationListSchema.parse(response.json()).find((each) => each.id === id);
  };

  test("tersimpan dan disiarkan ke pengirim serta perangkat lain milik pembaca", async () => {
    const { a, b, id, sa, sb } = await direct();
    const other = await connect(await login("web", b.phone));
    const userId = b.user.id;

    report(sb, id, "delivered", 3);
    const delivered = { conversationId: id, type: "delivered", seq: 3, userId };
    expect(await receive(sa)).toEqual([delivered]);
    expect(await receive(other)).toEqual([delivered]);
    expect(await stored(id, b)).toEqual([3, 0]);

    report(sb, id, "read", 3);
    const read = { ...delivered, type: "read" };
    expect(await receive(sa)).toEqual([read]);
    expect(await receive(other)).toEqual([read]);
    expect(await stored(id, b)).toEqual([3, 3]);

    await settle();
    expect(got(sb)).toEqual([]);
    const members = (await viewOf(a, id))?.members;
    expect(members?.find((each) => each.id === userId)).toMatchObject({
      deliveredSeq: 3,
      readSeq: 3,
    });
  });

  test("nomor tidak turun, yang lama tidak disiarkan lagi", async () => {
    const { b, id, sa, sb } = await direct();
    report(sb, id, "read", 2);
    await receive(sa);
    // Sekaligus delivered: read ikut menaikkannya.
    expect(await stored(id, b)).toEqual([2, 2]);

    report(sb, id, "read", 2);
    report(sb, id, "read", 1);
    report(sb, id, "delivered", 2);
    report(sb, id, "delivered", 1);
    await settle();
    expect(got(sa)).toEqual([]);
    expect(await stored(id, b)).toEqual([2, 2]);
  });

  test("seq di atas lastSeq dipotong", async () => {
    const { b, id, sa, sb } = await direct();
    report(sb, id, "delivered", 99);
    expect(await receive(sa)).toMatchObject([{ type: "delivered", seq: 3 }]);
    report(sb, id, "read", 99);
    expect(await receive(sa)).toMatchObject([{ type: "read", seq: 3 }]);
    expect(await stored(id, b)).toEqual([3, 3]);
  });

  test("grup: hanya pengirim pesan yang baru tercakup yang dikabari", async () => {
    const { a, b, c, id } = await group();
    const [sa, sb, sc] = [await connect(a), await connect(b), await connect(c)];
    report(sc, id, "read", 1);
    await receive(sa);
    await send(sb, id);

    report(sc, id, "read", 2);
    expect(await receive(sb)).toMatchObject([{ userId: c.user.id, seq: 2 }]);
    await settle();
    expect(got(sa)).toEqual([]);
  });

  test("pengirim yang sudah keluar tidak dikabari lagi", async () => {
    const { a, b, c, id } = await group();
    const [sa, sb, sc] = [await connect(a), await connect(b), await connect(c)];
    await send(sb, id);
    await leave(b, id);
    await send(sa, id);
    report(sc, id, "read", 99);
    expect(await receive(sa)).toMatchObject([{ userId: c.user.id }]);
    await settle();
    expect(got(sb)).toEqual([]);
  });

  test("seq yang sangat besar dipotong ke lastSeq", async () => {
    const { b, id, sa, sb } = await direct();
    report(sb, id, "read", 3_000_000_000);
    expect(await receive(sa)).toMatchObject([{ type: "read", seq: 3 }]);
    expect(await stored(id, b)).toEqual([3, 3]);
  });

  test("bukan anggota: tidak tersimpan dan tidak disiarkan", async () => {
    const { a, b, id, sa, sb } = await direct();
    const c = await login();
    const sc = await connect(c);
    report(sc, id, "read", 3);
    await settle();
    expect([got(sa), got(sb), got(sc)]).toEqual([[], [], []]);
    expect(await stored(id, c)).toBeUndefined();
    expect(await stored(id, a)).toEqual([0, 0]);
    expect(await stored(id, b)).toEqual([0, 0]);
  });

  test("data salah bentuk tidak memutus sambungan", async () => {
    const { b, id, sb } = await direct();
    const good = { conversationId: id, type: "read", seq: 3 };
    for (const input of [
      { ...good, type: "lain" },
      { ...good, seq: -1 },
      { ...good, seq: 1.5 },
      { ...good, conversationId: "abc" },
      {},
      null,
      "teks",
    ]) {
      sb.emit("receipt:send", input);
    }
    sb.emit("receipt:send");
    await settle();
    expect(await stored(id, b)).toEqual([0, 0]);
    sb.emit("receipt:send", good);
    await becomes(id, b, [3, 3]);
    expect(sb.connected).toBe(true);
  });

  test("anggota baru dan yang diajak lagi mulai dari lastSeq saat itu", async () => {
    const { a, c, id } = await group();
    const d = await login();
    await send(await connect(a), id);
    // Grup dibuat (1) dan satu pesan (2).
    await add(a, id, d);
    expect(await stored(id, d)).toEqual([2, 2]);

    await leave(c, id);
    expect(await stored(id, c)).toEqual([0, 0]);
    await send(await connect(a), id);
    const before = (await viewOf(a, id))?.lastSeq as number;
    await add(a, id, c);
    expect(await stored(id, c)).toEqual([before, before]);
  });

  test("yang sudah keluar hanya sampai leftSeq", async () => {
    const { a, b, c, id } = await group();
    const [sa, sc] = [await connect(a), await connect(c)];
    await send(sa, id);
    await leave(b, id);
    // Grup dibuat (1), satu pesan (2), b keluar (3), lalu dua pesan lagi.
    await send(sa, id, 2);
    report(sc, id, "read", 5);
    await becomes(id, c, [5, 5]);

    report(await connect(b), id, "read", 99);
    await becomes(id, b, [3, 3]);
    const view = await viewOf(b, id);
    expect(view?.lastSeq).toBe(3);
    expect(view?.members.find((each) => each.id === c.user.id)).toMatchObject({
      deliveredSeq: 3,
      readSeq: 3,
    });
  });
});
