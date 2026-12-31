import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  claimedPrekeysSchema,
  inboxSchema,
  keyStatusSchema,
  PREKEY_MAX,
  rosterSchema,
  sendReplySchema,
} from "@chatara/shared";
import { eq } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { deviceKeys, envelopes, prekeys, users } from "../src/db/schema.ts";
import { removeUnusedKeys } from "../src/keys/keys.ts";
import {
  app,
  call,
  database,
  expectError,
  hasServices,
  lastSeqOf,
  login,
  messagesIn,
  newMessage,
  newPhone,
  openChat,
  redis,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

const random = (bytes: number) => randomBytes(bytes).toString("base64").replace(/=+$/, "");
const newKey = () => random(32);
const newPrekey = () => ({ key: newKey(), signature: random(64) });
const newPrekeys = (count: number) => Array.from({ length: count }, newPrekey);
const newKeys = (accountKey = newKey()) => ({
  accountKey,
  identityKey: newKey(),
  signingKey: newKey(),
  certificate: random(64),
});

describe.skipIf(!hasServices)("kunci enkripsi", () => {
  // Didaftarkan setelah `useLogin`, supaya jalan selagi Redis masih tersambung.
  useLogin();
  const userIds: string[] = [];
  afterAll(async () => {
    const limits = userIds.flatMap((id) =>
      ["key-reset", "prekeys", "envelopes"].map((name) => `${name}:${id}`),
    );
    if (limits.length) await redis.del(...limits);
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
  const connect = async (session: Login) => {
    const socket = io(url, {
      auth: { token: session.accessToken },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    const events: string[] = [];
    socket.onAny((event) => events.push(event));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return { socket, events };
  };
  const eventOf = (socket: Socket, event: string) =>
    new Promise<unknown>((resolve) => socket.once(event, resolve));

  const signIn = async (phone = newPhone()) => {
    const session = await login("android", phone);
    userIds.push(session.user.id);
    return session;
  };
  const put = (who: Login, body: object) => call("PUT", "/v1/keys", who.accessToken, body);
  const register = async (who: Login, keys = newKeys()) => {
    const response = await put(who, keys);
    expect(response.statusCode, response.body).toBe(204);
    return keys;
  };
  const status = async (who: Login) =>
    keyStatusSchema.parse((await call("GET", "/v1/keys", who.accessToken)).json());
  const add = (who: Login, body: object) => call("POST", "/v1/keys/prekeys", who.accessToken, body);
  const inbox = async (who: Login) =>
    inboxSchema.parse((await call("GET", "/v1/keys/inbox", who.accessToken)).json());
  const clear = (who: Login, ids: string[]) =>
    call("POST", "/v1/keys/inbox/clear", who.accessToken, { ids });
  const rosterOf = (who: Login, id: string) =>
    call("GET", `/v1/conversations/${id}/devices`, who.accessToken);
  const roster = async (who: Login, id: string) => {
    const response = await rosterOf(who, id);
    expect(response.statusCode, response.body).toBe(200);
    return rosterSchema.parse(response.json());
  };
  const deviceIds = async (who: Login, id: string) =>
    (await roster(who, id)).people
      .flatMap((person) => person.devices.map((device) => device.deviceId))
      .sort();
  const ids = (...sessions: Login[]) => sessions.map((session) => session.deviceId).sort();
  const claim = async (who: Login, id: string, wanted: string[]) => {
    const response = await call("POST", `/v1/conversations/${id}/prekeys`, who.accessToken, {
      deviceIds: wanted,
    });
    expect(response.statusCode, response.body).toBe(200);
    return claimedPrekeysSchema.parse(response.json());
  };
  const send = (who: Login, id: string, targets: Login[], body = "isi") =>
    call("POST", `/v1/conversations/${id}/envelopes`, who.accessToken, {
      envelopes: targets.map(({ deviceId }) => ({ deviceId, type: 0, body })),
    });
  /** Dua orang dengan kunci terdaftar dan satu percakapan. */
  const chat = async () => {
    const [a, b] = [await signIn(), await signIn()];
    const [keysA, keysB] = [await register(a), await register(b)];
    const { id } = await openChat(a.accessToken, b.user.id);
    return { a, b, keysA, keysB, id };
  };
  const logout = async (who: Login) =>
    expect((await call("DELETE", `/v1/devices/${who.deviceId}`, who.accessToken)).statusCode).toBe(
      204,
    );
  const prekeysOf = (who: Login) =>
    database.db.select().from(prekeys).where(eq(prekeys.deviceId, who.deviceId));
  const envelopesOf = (who: Login) =>
    database.db.select().from(envelopes).where(eq(envelopes.deviceId, who.deviceId));

  test("semua alamat wajib login", async () => {
    const id = uuidv7();
    const all = [
      ["GET", "/v1/keys"],
      ["PUT", "/v1/keys"],
      ["POST", "/v1/keys/prekeys"],
      ["GET", "/v1/keys/inbox"],
      ["POST", "/v1/keys/inbox/clear"],
      ["GET", `/v1/conversations/${id}/devices`],
      ["POST", `/v1/conversations/${id}/prekeys`],
      ["POST", `/v1/conversations/${id}/envelopes`],
    ] as const;
    for (const [method, path] of all) {
      for (const token of [undefined, "bukan-token"]) {
        expectError(await call(method, path, token), 401, "unauthorized");
      }
    }
  });

  test("pengguna baru belum punya kunci, lalu mendaftarkannya", async () => {
    const a = await signIn();
    expect(await status(a)).toEqual({
      deviceId: a.deviceId,
      accountKey: null,
      identityKey: null,
      prekeyCount: 0,
    });
    expectError(await put(a, { ...newKeys(), identityKey: "pendek" }), 400, "invalid_request");
    const keys = await register(a);
    expect(await status(a)).toEqual({
      deviceId: a.deviceId,
      accountKey: keys.accountKey,
      identityKey: keys.identityKey,
      prekeyCount: 0,
    });
  });

  test("perangkat kedua: kunci akun sama diterima, beda ditolak 409", async () => {
    const phone = newPhone();
    const one = await signIn(phone);
    const two = await signIn(phone);
    const first = await register(one);
    expect(await status(two)).toMatchObject({ accountKey: first.accountKey, identityKey: null });
    expectError(await put(two, newKeys()), 409, "conflict");
    expect(await status(two)).toMatchObject({ accountKey: first.accountKey, identityKey: null });
    const second = await register(two, newKeys(first.accountKey));
    expect(await status(two)).toMatchObject({ identityKey: second.identityKey });
    expect(await status(one)).toMatchObject({ identityKey: first.identityKey });
  });

  test("isReset mengganti kunci akun dan mengeluarkan perangkat lain", async () => {
    const phone = newPhone();
    const one = await signIn(phone);
    const two = await signIn(phone);
    const first = await register(one);
    await register(two, newKeys(first.accountKey));
    const { socket: other } = await connect(one);
    const { socket: own } = await connect(two);
    const dropped = eventOf(other, "disconnect");

    const next = newKeys();
    await register(two, { ...next, isReset: true } as typeof next);
    expect(await dropped).toBe("io server disconnect");
    expect(own.connected).toBe(true);
    expectError(await call("GET", "/v1/keys", one.accessToken), 401, "unauthorized");
    expect(await status(two)).toMatchObject({
      accountKey: next.accountKey,
      identityKey: next.identityKey,
    });
  });

  test("dua kunci akun didaftarkan serentak: tepat satu yang menang", async () => {
    for (let i = 0; i < 3; i++) {
      const phone = newPhone();
      const both = [await signIn(phone), await signIn(phone)];
      const keys = [newKeys(), newKeys()];
      const all = await Promise.all(both.map((who, n) => put(who, keys[n] as object)));
      expect(all.map((r) => r.statusCode).sort()).toEqual([204, 409]);
      const winner = all.findIndex((r) => r.statusCode === 204);
      expect(await status(both[0] as Login)).toMatchObject({
        accountKey: keys[winner]?.accountKey,
      });
    }
  });

  test("identityKey milik orang lain ditolak, tanpa mengubah apa pun", async () => {
    const { a, b, keysA, keysB, id } = await chat();
    await add(a, { prekeys: newPrekeys(2) });
    const before = await roster(a, id);
    const second = await signIn(b.phone);
    await register(second, newKeys(keysB.accountKey));

    const stolen = { ...newKeys(keysB.accountKey), identityKey: keysA.identityKey };
    expectError(await put(b, stolen), 400, "invalid_request");
    // Reset kunci akun juga batal seluruhnya, jadi perangkat lain tidak ikut dikeluarkan.
    const reset = { ...stolen, accountKey: newKey(), isReset: true };
    expectError(await put(b, reset), 400, "invalid_request");

    expect(await status(a)).toMatchObject({ identityKey: keysA.identityKey, prekeyCount: 2 });
    expect(await status(b)).toMatchObject({
      accountKey: keysB.accountKey,
      identityKey: keysB.identityKey,
    });
    expect(await status(second)).toMatchObject({ accountKey: keysB.accountKey });
    expect((await roster(a, id)).people.find((p) => p.userId === a.user.id)).toEqual(
      before.people.find((p) => p.userId === a.user.id),
    );

    // Orang yang belum punya kunci tetap belum punya.
    const bare = await signIn();
    expectError(
      await put(bare, { ...newKeys(), identityKey: keysA.identityKey }),
      400,
      "invalid_request",
    );
    expect(await status(bare)).toMatchObject({ accountKey: null, identityKey: null });
  });

  test("identityKey milik perangkat sendiri pindah ke perangkat baru", async () => {
    const { a, b, keysA, id } = await chat();
    await add(a, { prekeys: newPrekeys(2) });
    const second = await signIn(a.phone);

    await register(second, keysA);
    expect(await status(second)).toMatchObject({ identityKey: keysA.identityKey, prekeyCount: 0 });
    expect(await status(a)).toMatchObject({ identityKey: null, prekeyCount: 0 });
    expect(await prekeysOf(a)).toEqual([]);
    expect(await deviceIds(b, id)).toEqual(ids(b, second));

    // Perangkat yang sama boleh mendaftar ulang dengan kuncinya sendiri.
    await register(second, keysA);
    expect(await status(second)).toMatchObject({ identityKey: keysA.identityKey });
  });

  test("daftar ulang: identityKey baru membuang prekey dan kiriman, yang sama tidak", async () => {
    const { a, b, keysB, id } = await chat();
    expect((await add(b, { prekeys: newPrekeys(3) })).statusCode).toBe(204);
    expect((await send(a, id, [b])).statusCode).toBe(204);

    await register(b, { ...keysB, certificate: random(64) });
    expect(await status(b)).toMatchObject({ prekeyCount: 3 });
    expect(await inbox(b)).toHaveLength(1);

    await register(b, newKeys(keysB.accountKey));
    expect(await status(b)).toMatchObject({ prekeyCount: 0 });
    expect(await inbox(b)).toEqual([]);
  });

  test("prekey: perlu daftar dulu, ganda diabaikan, lebih dari batas ditolak", async () => {
    const a = await signIn();
    expectError(await add(a, { prekeys: newPrekeys(1) }), 409, "conflict");
    await register(a);
    const some = newPrekeys(PREKEY_MAX - 1);
    expect((await add(a, { prekeys: some })).statusCode).toBe(204);
    expect((await add(a, { prekeys: some })).statusCode).toBe(204);
    expect(await status(a)).toMatchObject({ prekeyCount: PREKEY_MAX - 1 });
    const over = { prekeys: newPrekeys(2), fallback: newPrekey() };
    expectError(await add(a, over), 400, "invalid_request");
    expect(await prekeysOf(a)).toHaveLength(PREKEY_MAX - 1);
    const [row] = await database.db
      .select()
      .from(deviceKeys)
      .where(eq(deviceKeys.deviceId, a.deviceId));
    expect(row?.fallback).toBeNull();
    expect((await add(a, { prekeys: newPrekeys(1) })).statusCode).toBe(204);
    expect(await status(a)).toMatchObject({ prekeyCount: PREKEY_MAX });
  });

  test("penambahan prekey serentak tidak melewati batas", async () => {
    const a = await signIn();
    await register(a);
    const all = await Promise.all(
      Array.from({ length: 5 }, () => add(a, { prekeys: newPrekeys(20) })),
    );
    expect(all.map((r) => r.statusCode).sort()).toEqual([204, 204, 400, 400, 400]);
    expect(await prekeysOf(a)).toHaveLength(40);
  });

  test("roster: hanya perangkat anggota yang terdaftar, aktif, dan kuncinya berlaku", async () => {
    const { a, b, keysA, keysB, id } = await chat();
    const second = await signIn(a.phone);
    const outsider = await signIn();
    await register(outsider);
    const before = await roster(a, id);
    expect(await deviceIds(a, id)).toEqual(ids(a, b));
    const { accountKey, ...device } = keysB;
    expect(before.people.find((p) => p.userId === b.user.id)).toEqual({
      userId: b.user.id,
      accountKey,
      devices: [{ deviceId: b.deviceId, ...device }],
    });
    expect((await roster(b, id)).version).toBe(before.version);

    await register(second, newKeys(keysA.accountKey));
    const added = await roster(a, id);
    expect(await deviceIds(a, id)).toEqual(ids(a, b, second));
    expect(added.version).not.toBe(before.version);

    await logout(second);
    expect(await deviceIds(a, id)).toEqual(ids(a, b));
    expect((await roster(a, id)).version).toBe(before.version);

    // Lewat database, karena reset lewat API sekaligus mengeluarkan perangkat lamanya.
    await database.db.update(users).set({ accountKey: newKey() }).where(eq(users.id, b.user.id));
    expect(await deviceIds(a, id)).toEqual(ids(a));
    expect((await roster(a, id)).version).not.toBe(before.version);
    expect(await status(b)).toMatchObject({ identityKey: null, prekeyCount: 0 });

    expectError(await rosterOf(outsider, id), 404, "not_found");
    expectError(await rosterOf(a, uuidv7()), 404, "not_found");
  });

  test("roster grup: version berubah saat anggota keluar atau masuk", async () => {
    const [a, b, c, d] = [await signIn(), await signIn(), await signIn(), await signIn()];
    for (const who of [a, b, c, d]) await register(who);
    const id = uuidv7();
    const created = await call("POST", "/v1/conversations", a.accessToken, {
      type: "group",
      id,
      title: "Arisan",
      memberIds: [b.user.id, c.user.id],
    });
    expect(created.statusCode, created.body).toBe(200);
    const full = await roster(a, id);
    expect(await deviceIds(a, id)).toEqual(ids(a, b, c));

    const path = `/v1/conversations/${id}/members`;
    const left = await call("DELETE", `${path}/${c.user.id}`, c.accessToken);
    expect(left.statusCode, left.body).toBeLessThan(300);
    const smaller = await roster(a, id);
    expect(await deviceIds(a, id)).toEqual(ids(a, b));
    expect(smaller.version).not.toBe(full.version);
    expectError(await rosterOf(c, id), 404, "not_found");

    const joined = await call("POST", path, a.accessToken, { userIds: [d.user.id] });
    expect(joined.statusCode, joined.body).toBe(200);
    expect(await deviceIds(a, id)).toEqual(ids(a, b, d));
    expect((await roster(a, id)).version).not.toBe(smaller.version);
  });

  test("pesan dengan daftar perangkat lama ditolak conflict, tanpa nomor yang loncat", async () => {
    const [a, b, c] = [await signIn(), await signIn(), await signIn()];
    await register(a);
    const keysB = await register(b);
    await register(c);
    const id = uuidv7();
    const created = await call("POST", "/v1/conversations", a.accessToken, {
      type: "group",
      id,
      title: "Arisan",
      memberIds: [b.user.id],
    });
    expect(created.statusCode, created.body).toBe(200);
    const { socket } = await connect(a);
    const say = async (input: object) =>
      sendReplySchema.parse(await socket.timeout(5000).emitWithAck("message:send", input));
    const first = await newMessage(id);
    const firstReply = await say(first);
    expect(firstReply).toMatchObject({ ok: true });

    const second = await signIn(b.phone);
    const members = `/v1/conversations/${id}/members`;
    const changes: [string, () => Promise<unknown>][] = [
      ["perangkat mendaftar", () => register(second, newKeys(keysB.accountKey))],
      ["perangkat dikeluarkan", () => logout(second)],
      ["anggota ditambah", () => call("POST", members, a.accessToken, { userIds: [c.user.id] })],
      ["anggota dikeluarkan", () => call("DELETE", `${members}/${c.user.id}`, a.accessToken)],
      ["kunci akun diganti", () => register(b, { ...newKeys(), isReset: true } as typeof keysB)],
    ];
    for (const [what, change] of changes) {
      const stale = await newMessage(id);
      await change();
      const lastSeq = (await lastSeqOf(id)) as number;
      const stored = (await messagesIn(id)).length;
      expect(await say(stale), what).toMatchObject({ ok: false, error: "conflict" });
      expect(await messagesIn(id), what).toHaveLength(stored);
      expect(await lastSeqOf(id), what).toBe(lastSeq);
      // Versi dari alamat daftar perangkat diterima.
      const fresh = { ...stale, roster: (await roster(a, id)).version };
      expect(await say(fresh), what).toMatchObject({ ok: true, seq: lastSeq + 1 });
    }
    // Kiriman ulang yang sudah tersimpan tidak diperiksa lagi daftarnya.
    expect(first.roster).not.toBe((await roster(a, id)).version);
    expect(await say(first)).toEqual(firstReply);
  });

  test("ambil prekey: tiap kunci sekali, lalu fallback berulang", async () => {
    const { a, b, id } = await chat();
    const outsider = await signIn();
    await register(outsider);
    await add(outsider, { prekeys: newPrekeys(1) });
    const bare = await signIn(b.phone);
    const published = newPrekeys(30);
    expect((await add(b, { prekeys: published })).statusCode).toBe(204);

    const wanted = [b.deviceId, b.deviceId, bare.deviceId, outsider.deviceId, uuidv7()];
    const one = await claim(a, id, wanted);
    expect(one.map((c) => c.deviceId)).toEqual([b.deviceId]);
    // Satu permintaan hanya boleh menghabiskan satu kunci.
    expect(await prekeysOf(b)).toHaveLength(29);
    expect(await prekeysOf(outsider)).toHaveLength(1);

    const many = await Promise.all(Array.from({ length: 40 }, () => claim(a, id, [b.deviceId])));
    const handed = [one, ...many].flatMap((list) => list.map((c) => c.prekey.key));
    const once = handed.filter((key) => published.some((p) => p.key === key));
    expect(new Set(once).size).toBe(once.length);
    expect(once).toHaveLength(30 - (await prekeysOf(b)).length);
    // Sisanya bisa ada kalau semua baris sedang terkunci saat diminta.
    for (let left = (await prekeysOf(b)).length; left > 0; left--) {
      expect(await claim(a, id, [b.deviceId])).toHaveLength(1);
    }
    expect(await claim(a, id, [b.deviceId])).toEqual([]);

    const fallback = newPrekey();
    await add(b, { prekeys: [], fallback });
    for (let i = 0; i < 2; i++) {
      expect(await claim(a, id, [b.deviceId])).toEqual([
        { deviceId: b.deviceId, prekey: fallback },
      ]);
    }
    expectError(
      await call("POST", `/v1/conversations/${id}/prekeys`, outsider.accessToken, {
        deviceIds: [b.deviceId],
      }),
      404,
      "not_found",
    );
  });

  test("ambil prekey beberapa perangkat sekaligus: masing-masing satu", async () => {
    const { a, b, keysB, id } = await chat();
    const second = await signIn(b.phone);
    await register(second, newKeys(keysB.accountKey));
    for (const who of [a, b, second]) await add(who, { prekeys: newPrekeys(5) });
    const claimed = await claim(a, id, [a.deviceId, b.deviceId, second.deviceId]);
    expect(claimed.map((c) => c.deviceId).sort()).toEqual(ids(a, b, second));
    for (const who of [a, b, second]) expect(await prekeysOf(who)).toHaveLength(4);
  });

  test("kiriman: urut, lengkap dengan pengirimnya, dan hanya ke perangkat tujuan", async () => {
    const { a, b, keysA, id } = await chat();
    const outsider = await signIn();
    await register(outsider);
    const [mine, theirs, other] = [await connect(a), await connect(b), await connect(outsider)];

    const arrived = eventOf(theirs.socket, "envelopes:new");
    for (const body of ["satu", "dua", "tiga"]) {
      expect((await send(a, id, [b, outsider], body)).statusCode).toBe(204);
    }
    await arrived;
    const items = await inbox(b);
    expect(items.map((item) => item.body)).toEqual(["satu", "dua", "tiga"]);
    const { accountKey, ...device } = keysA;
    expect(items[0]).toMatchObject({ type: 0 });
    expect(items[0]?.sender).toEqual({
      userId: a.user.id,
      accountKey,
      deviceId: a.deviceId,
      ...device,
    });
    expect(await inbox(b)).toEqual(items);
    expect(await envelopesOf(outsider)).toEqual([]);

    // Satu putaran ke server, supaya event yang salah alamat sempat sampai.
    for (const { socket } of [mine, other]) {
      await socket.timeout(3000).emitWithAck("message:send", {});
    }
    expect(mine.events).not.toContain("envelopes:new");
    expect(other.events).not.toContain("envelopes:new");
  });

  test("kiriman: pengirim tanpa kunci 409, bukan anggota 404", async () => {
    const { a, b, id } = await chat();
    const bare = await signIn(a.phone);
    expectError(await send(bare, id, [b]), 409, "conflict");
    const outsider = await signIn();
    await register(outsider);
    expectError(await send(outsider, id, [b]), 404, "not_found");
    expectError(await send(a, id, []), 400, "invalid_request");
    expect(await envelopesOf(b)).toEqual([]);
  });

  test("hapus kiriman: hanya id yang disebut dan hanya milik sendiri", async () => {
    const { a, b, id } = await chat();
    await send(a, id, [b], "satu");
    await send(a, id, [b], "dua");
    const [first, second] = await inbox(b);
    const ownIds = [first?.id as string, second?.id as string];
    expect((await clear(a, ownIds)).statusCode).toBe(204);
    expect(await inbox(b)).toHaveLength(2);
    expect((await clear(b, [ownIds[0] as string, randomUUID()])).statusCode).toBe(204);
    expect((await inbox(b)).map((item) => item.id)).toEqual([ownIds[1]]);
    expectError(await clear(b, []), 400, "invalid_request");
  });

  test("removeUnusedKeys hanya membuang milik perangkat yang sudah keluar", async () => {
    const { a, b, keysB, id } = await chat();
    const gone = await signIn(b.phone);
    await register(gone, newKeys(keysB.accountKey));
    for (const who of [b, gone]) await add(who, { prekeys: newPrekeys(2) });
    await send(a, id, [b, gone]);
    await logout(gone);

    await removeUnusedKeys(database.db);
    expect(await prekeysOf(gone)).toEqual([]);
    expect(await envelopesOf(gone)).toEqual([]);
    expect(await prekeysOf(b)).toHaveLength(2);
    expect(await envelopesOf(b)).toHaveLength(1);
  });
});
