import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  type Conversation,
  conversationListSchema,
  conversationSchema,
  GROUP_MAX,
  groupEventSchema,
  type Message,
  messagePageSchema,
  type PushNotice,
  sendReplySchema,
  TITLE_MAX,
} from "@chatara/shared";
import { and, eq, inArray } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { conversationMembers, users } from "../src/db/schema.ts";
import {
  app,
  call,
  database,
  expectError,
  hasServices,
  login,
  messagesIn,
  newMessage,
  newPhone,
  openChat,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

const sends: { endpoint: string; notice: PushNotice }[] = [];
const sentTo = (endpoint: string) => sends.filter((item) => item.endpoint === endpoint);
/** Waktu untuk kiriman yang seharusnya tidak ada. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe.skipIf(!hasServices)("grup", () => {
  useLogin({
    web: {
      key: "kunci-publik",
      send: async ({ endpoint }, notice) => {
        sends.push({ endpoint, notice });
        return "sent";
      },
    },
  });

  let url = "";
  const open: Socket[] = [];
  beforeAll(async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    for (const socket of open.splice(0)) socket.close();
    sends.length = 0;
  });

  const people = (count: number) => Promise.all(Array.from({ length: count }, () => login("web")));
  const create = (by: Login, others: Login[], extra: object = {}) =>
    call("POST", "/v1/conversations", by.accessToken, {
      type: "group",
      id: uuidv7(),
      title: "Arisan",
      memberIds: others.map((other) => other.user.id),
      ...extra,
    });
  const ok = (response: Awaited<ReturnType<typeof call>>) => {
    expect(response.statusCode, response.body).toBe(200);
    return conversationSchema.parse(response.json());
  };
  /** `a` admin, `b` dan `c` anggota. */
  const group = async () => {
    const [a, b, c] = (await people(3)) as [Login, Login, Login];
    const { id } = ok(await create(a, [b, c]));
    return { a, b, c, id };
  };

  const rename = (by: Login, id: string, title: string) =>
    call("PATCH", `/v1/conversations/${id}`, by.accessToken, { title });
  const add = (by: Login, id: string, ...others: Login[]) =>
    call("POST", `/v1/conversations/${id}/members`, by.accessToken, {
      userIds: others.map((other) => other.user.id),
    });
  const setRole = (by: Login, id: string, target: Login, role: "admin" | "member") =>
    call("PATCH", `/v1/conversations/${id}/members/${target.user.id}`, by.accessToken, { role });
  const remove = (by: Login, id: string, target: Login = by) =>
    call("DELETE", `/v1/conversations/${id}/members/${target.user.id}`, by.accessToken);

  const list = async (by: Login) =>
    conversationListSchema.parse(
      (await call("GET", "/v1/conversations", by.accessToken)).json(),
    ) as Conversation[];
  const find = async (by: Login, id: string) => (await list(by)).find((item) => item.id === id);
  const roleOf = (conversation: Conversation | undefined, who: Login) =>
    conversation?.members.find((member) => member.id === who.user.id)?.role;
  const history = async (by: Login, id: string, query = "") => {
    const response = await call("GET", `/v1/conversations/${id}/messages${query}`, by.accessToken);
    expect(response.statusCode, response.body).toBe(200);
    return messagePageSchema.parse(response.json()).messages;
  };
  const seqs = async (by: Login, id: string, query = "") =>
    (await history(by, id, query)).map((message) => message.seq);
  const eventOf = ({ kind, payload }: { kind: string; payload: string }) => {
    expect(kind).toBe("system");
    return groupEventSchema.parse(JSON.parse(payload));
  };
  const stored = async (id: string) => (await messagesIn(id)).sort((x, y) => x.seq - y.seq);

  const connect = async (session: Login) => {
    const socket = io(url, {
      auth: { token: session.accessToken },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    const updates: { conversation: Conversation; messages: Message[] }[] = [];
    const received: Message[] = [];
    socket.on("conversation:updated", (update) => updates.push(update));
    socket.on("message:new", (message, reply) => {
      received.push(message);
      reply({ visible: false });
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return { socket, updates, received };
  };
  const send = async (socket: Socket, conversationId: string) => {
    const input = await newMessage(conversationId);
    return sendReplySchema.parse(await socket.timeout(5000).emitWithAck("message:send", input));
  };

  test("membuat grup: pembuat admin, pesan created, muncul di daftar semua", async () => {
    const { a, b, c, id } = await group();
    for (const who of [a, b, c]) {
      const found = await find(who, id);
      expect(found).toMatchObject({ type: "group", title: "Arisan", lastSeq: 1, joinedSeq: 0 });
      expect([a, b, c].map((member) => roleOf(found, member))).toEqual([
        "admin",
        "member",
        "member",
      ]);
    }
    const [first] = await history(b, id);
    expect(first).toMatchObject({ seq: 1, senderId: a.user.id });
    expect(eventOf(first as Message)).toEqual({ type: "created", title: "Arisan" });
  });

  test("permintaan diulang dengan ID sama: satu grup, satu pesan", async () => {
    const [a, b] = (await people(2)) as [Login, Login];
    const id = uuidv7();
    const all = await Promise.all(range(1, 5).map(() => create(a, [b], { id })));
    for (const response of all) expect(ok(response)).toMatchObject({ id, lastSeq: 1 });
    expect(ok(await create(a, [b], { id, title: "Lain" })).title).toBe("Arisan");
    expect(await messagesIn(id)).toHaveLength(1);
  });

  test("ID milik orang lain: 404; isian salah: 400", async () => {
    const { a, b, id } = await group();
    const d = await login();
    expectError(await create(d, [a], { id }), 404, "not_found");
    const direct = await openChat(a.accessToken, b.user.id);
    expectError(await create(a, [b], { id: direct.id }), 404, "not_found");
    for (const extra of [
      { title: "" },
      { title: "   " },
      { title: "x".repeat(TITLE_MAX + 1) },
      { title: "a\0b" },
      { memberIds: [] },
      { id: randomUUID() },
    ]) {
      expectError(await create(a, [b], extra), 400, "invalid_request");
    }
    expect(await messagesIn(id)).toHaveLength(1);
  });

  test("anggota baru tidak melihat pesan sebelum bergabung", async () => {
    const { a, b, id } = await group();
    const d = await login();
    ok(await rename(a, id, "Dua"));
    ok(await add(a, id, d));
    ok(await rename(a, id, "Tiga"));
    for (const query of ["", "?after=0"]) expect(await seqs(d, id, query)).toEqual([3, 4]);
    expect(await seqs(d, id, "?before=4")).toEqual([3]);
    expect(await seqs(d, id, "?before=3")).toEqual([]);
    expect(eventOf((await history(d, id))[0] as Message)).toEqual({
      type: "added",
      userIds: [d.user.id],
    });
    expect((await find(d, id))?.joinedSeq).toBe(2);
    expect((await find(b, id))?.joinedSeq).toBe(0);
  });

  test.each(["dikeluarkan", "keluar"])("yang %s: hanya melihat sampai saat itu", async (how) => {
    const { a, b, c, id } = await group();
    const sb = await connect(b);
    ok(how === "keluar" ? await remove(b, id) : await remove(a, id, b));
    ok(await rename(a, id, "Rahasia"));
    expect((await send((await connect(a)).socket, id)).ok).toBe(true);

    for (const query of ["", "?after=0"]) expect(await seqs(b, id, query)).toEqual([1, 2]);
    expect(await seqs(b, id, "?before=99")).toEqual([1, 2]);
    expect(await seqs(b, id, "?after=2")).toEqual([]);
    expect(eventOf((await history(b, id))[1] as Message)).toEqual(
      how === "keluar" ? { type: "left" } : { type: "removed", userId: b.user.id },
    );
    const mine = await find(b, id);
    expect(mine).toMatchObject({ title: "Arisan", lastSeq: 2 });
    expect(roleOf(mine, b)).toBe("left");
    expect(roleOf(await find(c, id), b)).toBe("left");

    expect(await send(sb.socket, id)).toMatchObject({ ok: false, error: "not_found" });
    expectError(await rename(b, id, "Punyaku"), 404, "not_found");
    expectError(await add(b, id, b), 404, "not_found");
    expectError(await remove(b, id), 404, "not_found");
    expect(await messagesIn(id)).toHaveLength(4);

    ok(await add(a, id, b));
    ok(await rename(a, id, "Baru"));
    const back = await find(b, id);
    expect(back).toMatchObject({ title: "Baru", joinedSeq: 4, lastSeq: 6 });
    expect(roleOf(back, b)).toBe("member");
    for (const query of ["", "?after=0"]) expect(await seqs(b, id, query)).toEqual([5, 6]);
    expect((await send(sb.socket, id)).ok).toBe(true);
  });

  test("bagi yang sudah keluar, anggota yang masuk lagi tetap left", async () => {
    const { a, b, c, id } = await group();
    const d = await login();
    ok(await remove(b, id));
    ok(await remove(a, id, c));
    ok(await add(a, id, c, d));
    ok(await setRole(a, id, c, "admin"));

    const old = await find(b, id);
    expect(roleOf(old, a)).toBe("admin");
    expect(roleOf(old, c)).toBe("left");
    // Yang baru pertama kali masuk setelah `b` keluar tidak terlihat.
    expect(roleOf(old, d)).toBeUndefined();

    // Keluar lalu masuk sekali lagi tidak membuatnya terlihat.
    ok(await remove(d, id));
    ok(await add(a, id, d));
    expect(roleOf(await find(b, id), d)).toBeUndefined();

    const now = await find(a, id);
    expect([c, d].map((who) => roleOf(now, who))).toEqual(["admin", "member"]);
    expect(roleOf(now, b)).toBe("left");
  });

  test("yang tidak pernah bersama tidak terlihat, walau lalu masuk lagi", async () => {
    const { a, b: budi, id } = await group();
    const ani = await login();
    ok(await remove(budi, id));
    ok(await add(a, id, ani));
    ok(await remove(ani, id));
    ok(await add(a, id, budi));

    const view = await find(ani, id);
    expect(roleOf(view, a)).toBe("admin");
    expect(roleOf(view, budi)).toBeUndefined();
    expect(JSON.stringify(view)).not.toContain(budi.user.phone);
  });

  test.each([
    ["Ani keluar dulu", ["ani", "budi"]],
    ["Budi keluar dulu", ["budi", "ani"]],
  ])("pernah bersama, %s, Budi masuk lagi: bagi Ani tetap left", async (_name, order) => {
    const { a, b: budi, c: ani, id } = await group();
    for (const who of order) ok(await remove(who === "ani" ? ani : budi, id));
    ok(await add(a, id, budi));

    expect(roleOf(await find(ani, id), budi)).toBe("left");
  });

  test("keluar lalu masuk lagi: bagi yang tetap anggota, ia member", async () => {
    const { a, b: budi, c: ani, id } = await group();
    ok(await remove(budi, id));
    ok(await add(a, id, budi));

    expect(roleOf(await find(ani, id), budi)).toBe("member");
  });

  test("masuk dua kali lagi setelah Ani keluar: Ani tetap tidak melihatnya", async () => {
    const { a, b: budi, id } = await group();
    const ani = await login();
    ok(await remove(budi, id));
    ok(await add(a, id, ani));
    ok(await remove(ani, id));
    ok(await add(a, id, budi));
    ok(await remove(budi, id));
    ok(await add(a, id, budi));

    const view = await find(ani, id);
    expect(roleOf(view, budi)).toBeUndefined();
    expect(JSON.stringify(view)).not.toContain(budi.user.phone);
  });

  test("hanya bersama di masa tengah: bagi Ani tetap left", async () => {
    const { a, b: budi, id } = await group();
    const ani = await login();
    ok(await remove(budi, id));
    ok(await add(a, id, ani));
    ok(await add(a, id, budi));
    ok(await remove(budi, id));
    ok(await remove(ani, id));
    ok(await add(a, id, budi));

    expect(roleOf(await find(ani, id), budi)).toBe("left");
  });

  test("bukan admin 403, orang luar 404", async () => {
    const { b, c, id } = await group();
    const d = await login();
    for (const [who, status, error] of [
      [b, 403, "forbidden"],
      [d, 404, "not_found"],
    ] as const) {
      expectError(await rename(who, id, "Lain"), status, error);
      expectError(await add(who, id, d), status, error);
      expectError(await remove(who, id, c), status, error);
      expectError(await setRole(who, id, c, "admin"), status, error);
    }
    expectError(await remove(d, id), 404, "not_found");
    expect(await messagesIn(id)).toHaveLength(1);
    expect((await find(c, id))?.title).toBe("Arisan");
  });

  test("chat 1-on-1: semua perubahan grup 404", async () => {
    const [a, b, c] = (await people(3)) as [Login, Login, Login];
    const { id } = await openChat(a.accessToken, b.user.id);
    for (const response of [
      await rename(a, id, "Grup"),
      await add(a, id, c),
      await setRole(a, id, b, "admin"),
      await remove(a, id, b),
      await remove(a, id),
    ]) {
      expectError(response, 404, "not_found");
    }
    expect(await messagesIn(id)).toHaveLength(0);
    const chat = await openChat(a.accessToken, b.user.id);
    expect(chat).toMatchObject({ title: null, lastSeq: 0 });
    expect(chat.members.map((member) => member.role)).toEqual(["member", "member"]);
  });

  test("menjadikan dan mencabut admin; admin satu-satunya tidak bisa mencabut diri", async () => {
    const { a, b, c, id } = await group();
    expectError(await setRole(a, id, a, "member"), 400, "invalid_request");
    expectError(await setRole(a, id, await login(), "admin"), 404, "not_found");
    expect(roleOf(ok(await setRole(a, id, b, "admin")), b)).toBe("admin");
    ok(await rename(b, id, "Oleh B"));
    expect(roleOf(ok(await setRole(b, id, a, "member")), a)).toBe("member");
    expectError(await rename(a, id, "Oleh A"), 403, "forbidden");
    expectError(await setRole(b, id, b, "member"), 400, "invalid_request");
    ok(await setRole(b, id, c, "member"));
    expect((await stored(id)).slice(1).map(eventOf)).toEqual([
      { type: "role", userId: b.user.id, role: "admin" },
      { type: "renamed", title: "Oleh B" },
      { type: "role", userId: a.user.id, role: "member" },
    ]);
  });

  test("admin terakhir keluar: anggota terlama jadi admin; yang terakhir bisa keluar", async () => {
    const [a, b, c] = (await people(3)) as [Login, Login, Login];
    const { id } = ok(await create(a, [c]));
    // b bergabung belakangan, jadi c yang paling lama walau b masuk akun lebih dulu.
    ok(await add(a, id, b));
    ok(await remove(a, id));
    const events = (await stored(id)).slice(2);
    expect(events.map((message) => message.seq)).toEqual([3, 4]);
    expect(events.map(eventOf)).toEqual([
      { type: "role", userId: c.user.id, role: "admin" },
      { type: "left" },
    ]);
    expect(roleOf(await find(b, id), c)).toBe("admin");
    expect(await seqs(a, id)).toEqual([1, 2, 3, 4]);

    ok(await remove(c, id));
    const last = ok(await remove(b, id));
    expect(roleOf(last, b)).toBe("left");
    expect(await seqs(b, id)).toEqual(range(2, 7));
  });

  test("maksimal 256 anggota; yang sudah anggota tidak ditambah lagi", async () => {
    const { a, b, id } = await group();
    const d = await login();
    const e = await login();
    const filler = await database.db
      .insert(users)
      .values(range(1, GROUP_MAX - 4).map(() => ({ phone: newPhone() })))
      .returning({ id: users.id });
    const ids = filler.map((user) => user.id);
    try {
      await database.db
        .insert(conversationMembers)
        .values(ids.map((userId) => ({ conversationId: id, userId })));
      expectError(await add(a, id, d, e), 400, "invalid_request");
      ok(await add(a, id, b));
      expect(await messagesIn(id)).toHaveLength(1);
      const full = ok(await add(a, id, b, d));
      expect(full.members).toHaveLength(GROUP_MAX);
      expect(eventOf((await history(a, id))[1] as Message)).toEqual({
        type: "added",
        userIds: [d.user.id],
      });
      expectError(await add(a, id, e), 400, "invalid_request");
    } finally {
      await database.db
        .delete(conversationMembers)
        .where(
          and(eq(conversationMembers.conversationId, id), inArray(conversationMembers.userId, ids)),
        );
      await database.db.delete(users).where(inArray(users.id, ids));
    }
  });

  test("pesan dan ganti judul serentak: seq unik tanpa lompatan", async () => {
    const { a, b, id } = await group();
    const { socket } = await connect(b);
    const [replies, renames] = await Promise.all([
      Promise.all(range(1, 10).map(() => send(socket, id))),
      Promise.all(range(1, 5).map((i) => rename(a, id, `Judul ${i}`))),
    ]);
    expect(replies.every((reply) => reply.ok)).toBe(true);
    for (const response of renames) ok(response);
    expect((await stored(id)).map((message) => message.seq)).toEqual(range(1, 16));
    expect((await find(a, id))?.lastSeq).toBe(16);
  });

  test("yang dikeluarkan saat sedang mengirim: pesannya ditolak", async () => {
    const { a, b, id } = await group();
    const { socket } = await connect(b);
    const holder = await database.pool.connect();
    let pending: Promise<[unknown, Awaited<ReturnType<typeof send>>]>;
    try {
      // Baris grup ditahan dulu, supaya urutannya pasti: mengeluarkan, baru mengirim.
      await holder.query("begin");
      await holder.query("select 1 from conversations where id = $1 for update", [id]);
      const removing = remove(a, id, b).then(ok);
      await settle();
      const sending = send(socket, id);
      await settle();
      pending = Promise.all([removing, sending]);
    } finally {
      await holder.query("commit");
      holder.release();
    }
    const [, reply] = await pending;
    expect(reply).toMatchObject({ ok: false, error: "not_found" });
    expect(await messagesIn(id)).toHaveLength(2);
  });

  test("conversation:updated sampai ke semua, menurut masing-masing", async () => {
    const { a, b, c, id } = await group();
    const d = await login();
    const [sa, sb, sc, sd] = [
      await connect(a),
      await connect(b),
      await connect(c),
      await connect(d),
    ];
    const all = [sa, sb, sc, sd];
    const arrived = (count: number, sockets = all) =>
      vi.waitFor(() => {
        for (const socket of sockets) expect(socket.updates).toHaveLength(count);
      });

    ok(await add(a, id, d));
    await arrived(1);
    for (const [socket, joinedSeq] of [
      [sa, 0],
      [sd, 1],
    ] as const) {
      const update = socket.updates[0];
      expect(conversationSchema.parse(update?.conversation).joinedSeq).toBe(joinedSeq);
      expect(update?.messages.map((message) => message.seq)).toEqual([2]);
    }

    ok(await remove(a, id, c));
    await arrived(2);
    expect(roleOf(sc.updates[1]?.conversation, c)).toBe("left");
    expect(sc.updates[1]?.conversation.lastSeq).toBe(3);
    expect(roleOf(sb.updates[1]?.conversation, b)).toBe("member");

    ok(await rename(a, id, "Arisan"));
    ok(await setRole(a, id, a, "admin"));
    ok(await add(a, id, b));
    expect((await send(sa.socket, id)).ok).toBe(true);
    await vi.waitFor(() => expect(sb.received).toHaveLength(1));
    ok(await rename(a, id, "Baru"));
    await arrived(3, [sa, sb, sd]);
    await settle();
    expect(sc.updates).toHaveLength(2);
    expect(sc.received).toHaveLength(0);
  });

  test("notifikasi memakai judul grup; pesan sistem tidak dinotifikasi", async () => {
    const { a, b, c, id } = await group();
    const endpoints: string[] = [];
    for (const who of [a, b, c]) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
      const target = {
        type: "web",
        endpoint,
        keys: { p256dh: "A".repeat(87), auth: "A".repeat(22) },
      };
      expect((await call("PUT", "/v1/push", who.accessToken, target)).statusCode).toBe(204);
      endpoints.push(endpoint);
    }
    const [own, ...others] = endpoints as [string, string, string];
    ok(await rename(a, id, "Keluarga"));
    await settle();
    expect(sends).toHaveLength(0);

    expect((await send((await connect(a)).socket, id)).ok).toBe(true);
    await vi.waitFor(() => {
      for (const endpoint of others) expect(sentTo(endpoint)).toHaveLength(1);
    });
    for (const endpoint of others) {
      expect(sentTo(endpoint)[0]?.notice).toStrictEqual({ conversationId: id, title: "Keluarga" });
    }
    await settle();
    expect(sentTo(own)).toHaveLength(0);
  });
});
