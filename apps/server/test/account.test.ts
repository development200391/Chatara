import type { AddressInfo } from "node:net";
import {
  type CallReply,
  type Conversation,
  callRecordSchema,
  conversationListSchema,
  conversationSchema,
  groupEventSchema,
  inboxSchema,
  linkSchema,
  loginResultSchema,
  type Message,
  messagePageSchema,
  type Person,
  type Presence,
  sendReplySchema,
  uploadSchema,
} from "@chatara/shared";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import {
  blocks,
  calls,
  conversationMembers,
  conversations,
  deviceKeys,
  devices,
  files,
  keyBackups,
  reports,
  users,
} from "../src/db/schema.ts";
import {
  app,
  askCode,
  call,
  database,
  deviceOf,
  expectError,
  hasServices,
  login,
  messagesIn,
  newIp,
  newMessage,
  newPhone,
  openChat,
  post,
  redis,
  refresh,
  storage,
  useLogin,
  uuidv7,
  verify,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;
type Update = { conversation: Conversation; messages: Message[] };

/** Waktu untuk kiriman yang seharusnya tidak ada. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
const WAIT = { timeout: 3000, interval: 10 };

describe.skipIf(!hasServices)("hapus akun", () => {
  useLogin();

  // Akun yang dihapus tidak punya nomor lagi, jadi tidak ikut dibersihkan `useLogin`.
  const userIds: string[] = [];
  // Didaftarkan setelah `useLogin`, supaya jalan lebih dulu.
  afterAll(async () => {
    if (userIds.length === 0) return;
    const joined = database.db
      .select({ id: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(inArray(conversationMembers.userId, userIds));
    await database.db.delete(conversations).where(inArray(conversations.id, joined));
    await database.db
      .delete(reports)
      .where(or(inArray(reports.reporterId, userIds), inArray(reports.reportedId, userIds)));
    await database.db.update(users).set({ avatarKey: null }).where(inArray(users.id, userIds));
    await database.db.delete(files).where(inArray(files.ownerId, userIds));
    await database.db.delete(users).where(inArray(users.id, userIds));
  });

  let url = "";
  const open: Socket[] = [];
  beforeAll(async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    for (const socket of open.splice(0)) socket.close();
  });

  const signIn = async (phone = newPhone()) => {
    const session = await login("android", phone);
    userIds.push(session.user.id);
    return session;
  };
  const connect = async (session: Login) => {
    const socket = io(url, {
      auth: { token: session.accessToken },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    const got = {
      updates: [] as Update[],
      users: [] as Person[],
      presence: [] as Presence[],
      messages: [] as Message[],
      ended: [] as { callId: string; outcome: string }[],
      reason: "",
    };
    socket.on("conversation:updated", (value) => got.updates.push(value));
    socket.on("user:updated", (value) => got.users.push(value));
    socket.on("presence", (value) => got.presence.push(value));
    socket.on("call:ended", (value) => got.ended.push(value));
    socket.on("call:incoming", (_call, reply) => reply({ visible: true }));
    socket.on("message:new", (value, reply) => {
      got.messages.push(value);
      reply({ visible: true });
    });
    socket.on("disconnect", (reason) => {
      got.reason = reason;
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return { socket, got };
  };

  const erase = (who: Login) => call("DELETE", "/v1/me", who.accessToken);
  const erased = async (who: Login) => {
    const response = await erase(who);
    expect(response.statusCode, response.body).toBe(204);
    return response;
  };
  const rowOf = async (id: string) =>
    (await database.db.select().from(users).where(eq(users.id, id)))[0];
  const exists = async (id: string) =>
    (await database.db.$count(conversations, eq(conversations.id, id))) === 1;
  const ok = (response: Awaited<ReturnType<typeof call>>) => {
    expect(response.statusCode, response.body).toBe(200);
    return conversationSchema.parse(response.json());
  };
  const send = async (socket: Socket, conversationId: string, extra: object = {}) =>
    sendReplySchema.parse(
      await socket
        .timeout(5000)
        .emitWithAck("message:send", await newMessage(conversationId, extra)),
    );
  const sent = async (socket: Socket, conversationId: string) => {
    const input = await newMessage(conversationId);
    const reply = await socket.timeout(5000).emitWithAck("message:send", input);
    expect(reply).toMatchObject({ ok: true });
    return input.id;
  };
  const list = async (who: Login) =>
    conversationListSchema.parse(
      (await call("GET", "/v1/conversations", who.accessToken)).json(),
    ) as Conversation[];
  const history = async (who: Login, id: string) => {
    const response = await call("GET", `/v1/conversations/${id}/messages`, who.accessToken);
    expect(response.statusCode, response.body).toBe(200);
    return messagePageSchema.parse(response.json()).messages;
  };
  const memberOf = (conversation: Conversation | undefined, who: Login) =>
    conversation?.members.find((member) => member.id === who.user.id);

  /** Dua orang yang sudah saling berkirim pesan. */
  const chat = async () => {
    const [a, b] = [await signIn(), await signIn()];
    const { id } = await openChat(a.accessToken, b.user.id);
    const [sa, sb] = [await connect(a), await connect(b)];
    const fromA = await sent(sa.socket, id);
    const fromB = await sent(sb.socket, id);
    return { a, b, sa, sb, id, fromA, fromB };
  };
  const createGroup = (by: Login, others: Login[]) =>
    call("POST", "/v1/conversations", by.accessToken, {
      type: "group",
      id: uuidv7(),
      title: "Arisan",
      memberIds: others.map((other) => other.user.id),
    });
  /** `a` admin, `b` dan `c` anggota. */
  const group = async () => {
    const [a, b, c] = [await signIn(), await signIn(), await signIn()];
    const { id } = ok(await createGroup(a, [b, c]));
    return { a, b, c, id };
  };
  const leave = (who: Login, id: string) =>
    call("DELETE", `/v1/conversations/${id}/members/${who.user.id}`, who.accessToken);
  const uploaded = async (who: Login) => {
    const id = uuidv7();
    const reserved = await call("POST", "/v1/uploads", who.accessToken, { id, size: 10 });
    const target = uploadSchema.parse(reserved.json()).url as string;
    const response = await app.inject({ method: "PUT", url: target, payload: Buffer.alloc(10) });
    expect(response.statusCode).toBe(204);
    return id;
  };

  test("tanpa login 401; dengan login 204 kosong; diulang 401", async () => {
    expectError(await call("DELETE", "/v1/me"), 401, "unauthorized");
    expectError(await call("DELETE", "/v1/me", "bukan-token"), 401, "unauthorized");
    const a = await signIn();
    expect((await erased(a)).body).toBe("");
    expectError(await erase(a), 401, "unauthorized");
    expectError(await call("GET", "/v1/me", a.accessToken), 401, "unauthorized");
  });

  test("data diri, perangkat, cadangan, dan blokir hilang; kunci publik tetap", async () => {
    const phone = newPhone();
    const one = await signIn(phone);
    const two = await signIn(phone);
    const other = await signIn();
    const { id } = one.user;
    const key = () => Buffer.from(uuidv7().repeat(2)).toString("base64").slice(0, 43);
    const keys = {
      accountKey: key(),
      identityKey: key(),
      signingKey: key(),
      certificate: "c".repeat(86),
    };
    expect((await call("PUT", "/v1/keys", one.accessToken, keys)).statusCode).toBe(204);
    const profile = { name: "Ani", about: "halo", avatarKey: await uploaded(one) };
    expect((await call("PATCH", "/v1/me", one.accessToken, profile)).statusCode).toBe(200);
    await database.db
      .insert(keyBackups)
      .values({ userId: id, senderId: id, groupId: key(), firstIndex: 0, body: "isi" });
    ok(await call("PUT", `/v1/blocks/${other.user.id}`, one.accessToken));
    ok(await call("PUT", `/v1/blocks/${id}`, other.accessToken));

    await erased(one);

    expect(await rowOf(id)).toMatchObject({
      phone: null,
      name: null,
      about: null,
      avatarKey: null,
      accountKey: null,
      showsActivity: false,
      deletedAt: expect.any(Date),
    });
    for (const device of [one, two]) {
      expect(await deviceOf(device.deviceId)).toMatchObject({
        revokedAt: expect.any(Date),
        pushToken: null,
        name: "",
      });
      expect((await refresh(device.token)).statusCode).toBe(401);
      expectError(await call("GET", "/v1/me", device.accessToken), 401, "unauthorized");
    }
    expect(await database.db.$count(keyBackups, eq(keyBackups.userId, id))).toBe(0);
    expect(
      await database.db.$count(blocks, or(eq(blocks.blockerId, id), eq(blocks.blockedId, id))),
    ).toBe(0);
    expect(await database.db.$count(deviceKeys, eq(deviceKeys.deviceId, one.deviceId))).toBe(1);
  });

  test("teman yang offline tetap mendapat kiriman kunci terakhirnya", async () => {
    const { a, b, id } = await chat();
    const random = () => Buffer.from(uuidv7().repeat(2)).toString("base64").slice(3, 46);
    for (const who of [a, b]) {
      const keys = {
        accountKey: random(),
        identityKey: random(),
        signingKey: random(),
        certificate: "c".repeat(86),
      };
      expect((await call("PUT", "/v1/keys", who.accessToken, keys)).statusCode).toBe(204);
    }
    const envelopes = [{ deviceId: b.deviceId, type: 0, body: "kunci" }];
    const posted = await call("POST", `/v1/conversations/${id}/envelopes`, a.accessToken, {
      envelopes,
    });
    expect(posted.statusCode, posted.body).toBe(204);
    await erased(a);

    const inbox = await call("GET", "/v1/keys/inbox", b.accessToken);
    expect(inboxSchema.parse(inbox.json()).map((item) => item.body)).toEqual(["kunci"]);
  });

  test("nomor yang sama mendaftar lagi sebagai pengguna baru tanpa chat lama", async () => {
    const { a } = await chat();
    await erased(a);
    const again = await signIn(a.phone);
    expect(again.user.id).not.toBe(a.user.id);
    expect(again.user).toMatchObject({ phone: a.phone, name: null });
    expect(await list(again)).toEqual([]);
  });

  test("pencarian nomor dan pencocokan kontak tidak menemukannya", async () => {
    const [a, b] = [await signIn(), await signIn()];
    await erased(a);
    const lookup = await call("POST", "/v1/users/lookup", b.accessToken, { phone: a.phone });
    expectError(lookup, 404, "not_found");
    const match = await call("POST", "/v1/contacts/match", b.accessToken, { phones: [a.phone] });
    expect(match.statusCode, match.body).toBe(200);
    expect(match.json()).toEqual([]);
  });

  test("chat 1-on-1 tetap terbaca, tanpa nama dan nomor, tapi tidak bisa dipakai lagi", async () => {
    const { a, b, sb, id, fromA, fromB } = await chat();
    ok(await call("PUT", `/v1/blocks/${b.user.id}`, a.accessToken));
    await erased(a);

    const [conversation] = await list(b);
    expect(conversation?.id).toBe(id);
    expect(memberOf(conversation, a)).toMatchObject({ phone: null, name: null });
    expect((await history(b, id)).map((message) => message.id)).toEqual([fromA, fromB]);

    for (const extra of [
      {},
      { kind: "edit", targetId: fromB },
      { kind: "delete", targetId: fromB },
    ]) {
      expect(await send(sb.socket, id, extra)).toMatchObject({ ok: false, error: "forbidden" });
    }
    expect(await messagesIn(id)).toHaveLength(2);
    const reply = (await sb.socket
      .timeout(5000)
      .emitWithAck("call:start", { id: uuidv7(), conversationId: id, kind: "voice" })) as CallReply;
    expect(reply).toMatchObject({ ok: false, error: "forbidden" });
    const reopened = await call("POST", "/v1/conversations", b.accessToken, {
      type: "direct",
      userId: a.user.id,
    });
    expectError(reopened, 404, "not_found");
  });

  test("keluar dari grup dengan catatan biasa; anggota lain dikabari tanpa data diri", async () => {
    const { a, b, c } = await group();
    const [sb, sc] = [await connect(b), await connect(c)];
    await erased(a);

    for (const [who, { got }] of [
      [b, sb],
      [c, sc],
    ] as const) {
      await vi.waitFor(() => expect(got.updates).toHaveLength(1), WAIT);
      const [update] = got.updates;
      expect(memberOf(update?.conversation, a)).toMatchObject({
        role: "left",
        phone: null,
        name: null,
      });
      expect(JSON.stringify(update)).not.toContain(a.phone);
      const events = update?.messages.map((message) => {
        expect(message).toMatchObject({ kind: "system", senderId: a.user.id });
        return groupEventSchema.parse(JSON.parse(message.payload));
      });
      expect(events?.map((event) => event.type)).toEqual(["role", "left"]);
      expect(memberOf(update?.conversation, who)).toBeDefined();
    }
    // Satu-satunya admin, jadi diteruskan.
    const [conversation] = await list(b);
    const roles = [b, c].map((who) => memberOf(conversation, who)?.role).sort();
    expect(roles).toEqual(["admin", "member"]);
  });

  test("tidak bisa ditambahkan ke grup atau dipakai membuat grup", async () => {
    const { a, b, id } = await group();
    const gone = await signIn();
    await erased(gone);
    const added = await call("POST", `/v1/conversations/${id}/members`, a.accessToken, {
      userIds: [gone.user.id],
    });
    expectError(added, 404, "not_found");
    expectError(await createGroup(a, [gone]), 404, "not_found");
    const mixed = ok(await createGroup(a, [gone, b]));
    expect(memberOf(mixed, gone)).toBeUndefined();
  });

  test("chat berdua baru dihapus setelah keduanya menghapus akun", async () => {
    const { a, b, id } = await chat();
    await erased(a);
    expect(await exists(id)).toBe(true);
    await erased(b);
    expect(await exists(id)).toBe(false);
    expect(await messagesIn(id)).toEqual([]);
  });

  test("keduanya menghapus akun bersamaan: chat berdua tetap dihapus", async () => {
    const left: boolean[] = [];
    for (let i = 0; i < 5; i++) {
      const [a, b] = [await signIn(), await signIn()];
      const { id } = await openChat(a.accessToken, b.user.id);
      const both = await Promise.all([erase(a), erase(b)]);
      expect(both.map((response) => response.statusCode)).toEqual([204, 204]);
      left.push(await exists(id));
    }
    expect(left).toEqual([false, false, false, false, false]);
  });

  test("grup yang isinya hanya dia dihapus; yang masih punya pembaca tetap", async () => {
    const { a, b, c, id } = await group();
    ok(await leave(b, id));
    ok(await leave(c, id));
    const alone = await group();
    ok(await leave(alone.b, alone.id));
    ok(await leave(alone.c, alone.id));
    await erased(alone.b);
    await erased(alone.c);

    await erased(a);
    await erased(alone.a);
    // `b` dan `c` sudah keluar, tapi masih bisa membaca.
    expect(await exists(id)).toBe(true);
    expect(await history(b, id)).not.toEqual([]);
    expect(await exists(alone.id)).toBe(false);
  });

  test("semua perangkatnya diputus; teman dikabari dan status tidak terlihat", async () => {
    const { a, sa, sb, id } = await chat();
    const second = await connect(await signIn(a.phone));
    sa.socket.emit("presence:active", true);
    sb.socket.emit("presence:watch", a.user.id);
    await vi.waitFor(() => expect(sb.got.presence.at(-1)?.isOnline).toBe(true), WAIT);

    await erased(a);
    await vi.waitFor(() => {
      expect([sa.got.reason, second.got.reason]).toEqual(Array(2).fill("io server disconnect"));
      expect(sb.got.users.at(-1)).toMatchObject({ id: a.user.id, phone: null, name: null });
    }, WAIT);
    await settle();
    const hidden = { userId: a.user.id, isOnline: false, lastSeenAt: null };
    expect(sb.got.presence.at(-1)).toEqual(hidden);

    const before = sb.got.presence.length;
    sb.socket.emit("presence:watch", a.user.id);
    await settle();
    expect(sb.got.presence.slice(before)).toEqual([]);
    expect(await messagesIn(id)).toHaveLength(2);
  });

  test.each([
    ["peneleponnya, masih berdering", "caller", false, "missed"],
    ["yang ditelepon, masih berdering", "callee", false, "missed"],
    ["peneleponnya, sudah diangkat", "caller", true, "answered"],
    ["yang ditelepon, sudah diangkat", "callee", true, "answered"],
  ])("panggilan berakhir: dihapus %s", async (_name, side, answer, outcome) => {
    const { a, b, sa, sb, id } = await chat();
    const callId = uuidv7();
    const start = { id: callId, conversationId: id, kind: "voice" };
    expect(await sa.socket.timeout(5000).emitWithAck("call:start", start)).toMatchObject({
      ok: true,
    });
    if (answer) {
      expect(await sb.socket.timeout(5000).emitWithAck("call:answer", callId)).toMatchObject({
        ok: true,
      });
    }
    const [gone, stays, view] = side === "caller" ? [a, b, sb] : [b, a, sa];
    await erased(gone);

    await vi.waitFor(() => expect(view.got.ended).toEqual([{ callId, outcome }]), WAIT);
    expect(await database.db.$count(calls, eq(calls.id, callId))).toBe(0);
    const record = (await history(stays, id)).find((message) => message.kind === "call");
    expect(callRecordSchema.parse(JSON.parse(record?.payload ?? "{}"))).toMatchObject({ outcome });
  });

  test("foto profil terhapus, kecuali masih dipakai sebagai foto grup", async () => {
    const [a, b, c] = [await signIn(), await signIn(), await signIn()];
    const [own, shared] = [await uploaded(a), await uploaded(c)];
    const setPhoto = async (who: Login, avatarKey: string) => {
      const response = await call("PATCH", "/v1/me", who.accessToken, { avatarKey });
      expect(response.statusCode, response.body).toBe(200);
    };
    await setPhoto(a, own);
    await setPhoto(c, shared);
    const { id } = ok(await createGroup(c, [b]));
    ok(await call("PATCH", `/v1/conversations/${id}`, c.accessToken, { avatarKey: shared }));

    await erased(a);
    await erased(c);
    await vi.waitFor(async () => {
      expect(await storage.sizeOf(own)).not.toBe(10);
      expect(await database.db.$count(files, eq(files.id, own))).toBe(0);
    }, WAIT);
    await settle();
    expect(await storage.sizeOf(shared)).toBe(10);
    expect(await database.db.$count(files, eq(files.id, shared))).toBe(1);
  });

  test("tetap bisa dilaporkan, laporan lama tetap ada; ID tidak dikenal 404", async () => {
    const [a, b] = [await signIn(), await signIn()];
    const report = (userId: string) =>
      call("POST", "/v1/reports", b.accessToken, { userId, reason: "spam" });
    expect((await report(a.user.id)).statusCode).toBe(204);
    await erased(a);
    expect((await report(a.user.id)).statusCode).toBe(204);
    expect(await database.db.$count(reports, eq(reports.reportedId, a.user.id))).toBe(2);
    expectError(await report(uuidv7()), 404, "not_found");
    await redis.del(`reports:${b.user.id}`);
  });

  test("dua perangkat menghapus bersamaan: satu 204, satu 401", async () => {
    for (let i = 0; i < 5; i++) {
      const phone = newPhone();
      const one = await signIn(phone);
      const two = await signIn(phone);
      ok(await createGroup(one, [await signIn()]));
      const both = await Promise.all([erase(one), erase(two)]);
      expect(both.map((response) => response.statusCode).sort()).toEqual([204, 401]);
    }
  });

  test("bersamaan dengan pesan masuk ke grupnya: tidak ada galat internal", async () => {
    for (let i = 0; i < 3; i++) {
      const { a, b, c, id } = await group();
      const sockets = [await connect(a), await connect(b), await connect(c)];
      const inputs = await Promise.all(Array.from({ length: 15 }, () => newMessage(id)));
      const replies = inputs.map((input, n) =>
        sockets[n % 3]?.socket
          .timeout(4000)
          .emitWithAck("message:send", input)
          // Perangkat yang dihapus diputus, jadi balasannya bisa tidak pernah sampai.
          .catch(() => undefined),
      );
      const [response, ...all] = await Promise.all([erase(a), ...replies]);
      expect(response?.statusCode, response?.body).toBe(204);
      expect(all.filter((reply) => reply?.error === "internal")).toEqual([]);
    }
  }, 30_000);

  test("ditambahkan ke grup bersamaan dengan hapus akun: tidak tertinggal sebagai anggota", async () => {
    const stuck: number[] = [];
    for (let i = 0; i < 10; i++) {
      const { a, id } = await group();
      const gone = await signIn();
      const [added, removed] = await Promise.all([
        call("POST", `/v1/conversations/${id}/members`, a.accessToken, {
          userIds: [gone.user.id],
        }),
        erase(gone),
      ]);
      expect(removed.statusCode, removed.body).toBe(204);
      expect([200, 404], added.body).toContain(added.statusCode);
      const rows = await database.db
        .select()
        .from(conversationMembers)
        .where(eq(conversationMembers.userId, gone.user.id));
      if (rows.some((row) => row.leftSeq === null)) stuck.push(i);
    }
    expect(stuck).toEqual([]);
  }, 30_000);

  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Keduanya serentak, dengan jeda yang digeser tiap putaran supaya titik temunya bervariasi. */
  const race = <A, B>(round: number, first: () => Promise<A>, second: () => Promise<B>) => {
    const shift = (round % 9) - 4;
    return Promise.all([
      pause(Math.max(0, -shift) * 10).then(first),
      pause(Math.max(0, shift) * 10).then(second),
    ]);
  };
  /** Grup yang masih mencatat akun ini sebagai anggota. */
  const activeGroups = (userId: string) =>
    database.db
      .select({ id: conversations.id })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversations.id, conversationMembers.conversationId))
      .where(
        and(
          eq(conversationMembers.userId, userId),
          isNull(conversationMembers.leftSeq),
          eq(conversations.type, "group"),
        ),
      );
  const activeDevices = (userId: string) =>
    database.db.$count(devices, and(eq(devices.userId, userId), isNull(devices.revokedAt)));

  test("balapan: dibuatkan grup sambil menghapus akun", async () => {
    const [a, b] = [await signIn(), await signIn()];
    for (let i = 0; i < 9; i++) {
      const x = await signIn();
      const [created, removed] = await race(
        i,
        () => createGroup(a, [x, b]),
        () => erase(x),
      );
      expect(removed.statusCode, removed.body).toBe(204);
      expect([200, 201, 404], created.body).toContain(created.statusCode);
      expect(await activeGroups(x.user.id)).toEqual([]);
    }
  }, 30_000);

  test("balapan: membuat grup sambil menghapus akunnya sendiri", async () => {
    const b = await signIn();
    for (let i = 0; i < 9; i++) {
      const x = await signIn();
      const [created, removed] = await race(
        i,
        () => createGroup(x, [b]),
        () => erase(x),
      );
      expect(removed.statusCode, removed.body).toBe(204);
      expect([200, 201, 401, 404], created.body).toContain(created.statusCode);
      expect(await activeGroups(x.user.id)).toEqual([]);
    }
  }, 30_000);

  test("balapan: dikeluarkan admin sambil menghapus akun", async () => {
    const { a, id } = await group();
    for (let i = 0; i < 9; i++) {
      const x = await signIn();
      ok(
        await call("POST", `/v1/conversations/${id}/members`, a.accessToken, {
          userIds: [x.user.id],
        }),
      );
      const path = `/v1/conversations/${id}/members/${x.user.id}`;
      const [kicked, removed] = await race(
        i,
        () => call("DELETE", path, a.accessToken),
        () => erase(x),
      );
      expect(removed.statusCode, removed.body).toBe(204);
      expect([200, 404], kicked.body).toContain(kicked.statusCode);
      expect(await activeGroups(x.user.id)).toEqual([]);
    }
  }, 30_000);

  test("balapan: masuk lagi dengan nomor yang sama sambil menghapus akun", async () => {
    for (let i = 0; i < 18; i++) {
      const x = await signIn();
      const code = await askCode(x.phone);
      const [response, removed] = await race(
        i,
        () => verify(x.phone, code),
        () => erase(x),
      );
      expect(removed.statusCode, removed.body).toBe(204);
      expect([200, 401], response.body).toContain(response.statusCode);
      expect(await activeDevices(x.user.id)).toBe(0);
      if (response.statusCode !== 200) continue;
      const session = loginResultSchema.parse(response.json());
      userIds.push(session.user.id);
      const after = await call("GET", "/v1/me", session.accessToken);
      expect(after.statusCode).toBe(session.user.id === x.user.id ? 401 : 200);
    }
  }, 30_000);

  test("balapan: mengubah profil dan mendaftarkan kunci sambil menghapus akun", async () => {
    const key = () => Buffer.from(uuidv7().repeat(2)).toString("base64").slice(3, 46);
    for (let i = 0; i < 18; i++) {
      const phone = newPhone();
      const one = await signIn(phone);
      const two = await signIn(phone);
      const keys = {
        accountKey: key(),
        identityKey: key(),
        signingKey: key(),
        certificate: "c".repeat(86),
      };
      const [changed, removed] = await race(
        i,
        () =>
          i % 2
            ? call("PATCH", "/v1/me", two.accessToken, { name: "Hantu" })
            : call("PUT", "/v1/keys", two.accessToken, keys),
        () => erase(one),
      );
      expect(removed.statusCode, removed.body).toBe(204);
      expect([200, 204, 401], changed.body).toContain(changed.statusCode);
      expect(await rowOf(one.user.id)).toMatchObject({ name: null, accountKey: null });
    }
  }, 30_000);

  test("balapan: pesan, anggota, dan hapus akun di grup yang sama tanpa deadlock", async () => {
    for (let round = 0; round < 3; round++) {
      const people: Login[] = [];
      for (let i = 0; i < 6; i++) people.push(await signIn());
      const [first, ...others] = people as [Login, ...Login[]];
      const groups: string[] = [];
      for (let i = 0; i < 3; i++) {
        const { id } = ok(await createGroup(first, others));
        for (const other of others) {
          const path = `/v1/conversations/${id}/members/${other.user.id}`;
          ok(await call("PATCH", path, first.accessToken, { role: "admin" }));
        }
        groups.push(id);
      }
      const sockets: Socket[] = [];
      for (const person of people) sockets.push((await connect(person)).socket);
      const at = (i: number) => people[i % people.length] as Login;
      /** Separuh pertama menghapus akun. */
      const leaving = people.slice(0, 3);
      const chats: [number, string][] = [];
      for (const [i, j] of [
        [0, 1],
        [2, 3],
        [4, 5],
        [1, 4],
      ] as const) {
        const { id } = await openChat(at(i).accessToken, at(j).user.id);
        chats.push([i, id], [j, id]);
      }
      for (const [i, id] of [...chats]) await sent(sockets[i] as Socket, id);

      const targets = [
        ...chats,
        ...groups.flatMap((id) => people.map((_, i): [number, string] => [i, id])),
      ];
      const inputs = await Promise.all(targets.map(([, id]) => newMessage(id)));
      const messages = targets.map(async ([i], n) => ({
        sender: at(i),
        reply: await (sockets[i] as Socket)
          .timeout(8000)
          .emitWithAck("message:send", inputs[n])
          .catch(() => "tanpa balasan"),
      }));
      const changes = groups.flatMap((id) =>
        [3, 4, 5].flatMap((i) => {
          const path = `/v1/conversations/${id}/members`;
          const target = at(i + 1 + round);
          return [
            call("DELETE", `${path}/${target.user.id}`, at(i).accessToken),
            call("POST", path, at(i).accessToken, { userIds: [target.user.id] }),
          ];
        }),
      );
      const [removed, changed, replies] = await Promise.all([
        Promise.all(leaving.map((who, i) => pause(i * 10).then(() => erase(who)))),
        Promise.all(changes),
        Promise.all(messages),
      ]);

      expect(removed.map((response) => response.statusCode)).toEqual([204, 204, 204]);
      const failed = changed.filter((response) => response.statusCode >= 500);
      expect(failed.map((response) => response.body)).toEqual([]);
      expect(replies.filter(({ reply }) => reply.error === "internal")).toEqual([]);
      const lost = replies.filter(
        ({ sender, reply }) => reply === "tanpa balasan" && !leaving.includes(sender),
      );
      expect(lost).toEqual([]);
      for (const who of leaving) {
        expect(await activeGroups(who.user.id)).toEqual([]);
        expect(await activeDevices(who.user.id)).toBe(0);
      }
    }
  }, 60_000);

  test("QR yang disetujui sebelum akunnya dihapus tidak menghasilkan sesi", async () => {
    const x = await signIn();
    const ip = newIp();
    const device = { platform: "web", name: "Layar tes" };
    const link = linkSchema.parse((await post("link", { device }, ip)).json());
    const account = {
      identityKey: "A".repeat(43),
      message: { type: 0, body: "kunci" },
    };
    const approved = await call("POST", `/v1/link/${link.code}`, x.accessToken, account);
    expect(approved.statusCode, approved.body).toBe(204);
    await erased(x);

    const claimed = await post("link/claim", { code: link.code, secret: link.secret });
    expect([401, 404, 410], claimed.body).toContain(claimed.statusCode);
    expect(claimed.cookies).toEqual([]);
    expect(await activeDevices(x.user.id)).toBe(0);
    await redis.del(`link:ip:${ip}`);
  });
});
