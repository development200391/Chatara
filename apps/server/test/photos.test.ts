import type { AddressInfo } from "node:net";
import {
  AVATAR_MAX,
  type Conversation,
  conversationListSchema,
  conversationSchema,
  downloadSchema,
  groupEventSchema,
  sendReplySchema,
  type User,
  uploadSchema,
  userSchema,
} from "@chatara/shared";
import { eq, sql } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { Database } from "../src/db/client.ts";
import { files } from "../src/db/schema.ts";
import { removeUnusedFiles } from "../src/files/files.ts";
import {
  app,
  call,
  database,
  expectError,
  hasServices,
  lastSeqOf,
  login,
  messagesIn,
  openChat,
  redis,
  storage,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

/** Waktu untuk kiriman yang seharusnya tidak ada. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

describe.skipIf(!hasServices)("foto profil dan foto grup", () => {
  useLogin();

  let url = "";
  const open: Socket[] = [];
  beforeAll(async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    for (const socket of open.splice(0)) socket.close();
  });

  const reserve = async (by: Login, size = 10) => {
    const id = uuidv7();
    const response = await call("POST", "/v1/uploads", by.accessToken, { id, size });
    expect(response.statusCode, response.body).toBe(200);
    return { id, target: uploadSchema.parse(response.json()).url as string };
  };
  const uploaded = async (by: Login, size = 10) => {
    const { id, target } = await reserve(by, size);
    const response = await app.inject({ method: "PUT", url: target, payload: Buffer.alloc(size) });
    expect(response.statusCode).toBe(204);
    return id;
  };
  const patchMe = (by: Login, body: object) => call("PATCH", "/v1/me", by.accessToken, body);
  const setPhoto = async (by: Login, avatarKey: string | null) => {
    const response = await patchMe(by, { avatarKey });
    expect(response.statusCode, response.body).toBe(200);
    return userSchema.parse(response.json());
  };
  const photoOf = async (by: Login) =>
    userSchema.parse((await call("GET", "/v1/me", by.accessToken)).json()).avatarKey;
  const readable = async (by: Login, id: string) =>
    (await call("GET", `/v1/files/${id}`, by.accessToken)).statusCode;

  const ok = (response: Awaited<ReturnType<typeof call>>) => {
    expect(response.statusCode, response.body).toBe(200);
    return conversationSchema.parse(response.json());
  };
  /** `a` admin, `b` anggota. */
  const group = async () => {
    const [a, b] = [await login(), await login()];
    const { id } = ok(
      await call("POST", "/v1/conversations", a.accessToken, {
        type: "group",
        id: uuidv7(),
        title: "Arisan",
        memberIds: [b.user.id],
      }),
    );
    return { a, b, id };
  };
  const change = (by: Login, id: string, body: object) =>
    call("PATCH", `/v1/conversations/${id}`, by.accessToken, body);
  const remove = async (by: Login, id: string, target: Login) =>
    ok(await call("DELETE", `/v1/conversations/${id}/members/${target.user.id}`, by.accessToken));
  const find = async (by: Login, id: string) => {
    const response = await call("GET", "/v1/conversations", by.accessToken);
    const list = conversationListSchema.parse(response.json()) as Conversation[];
    return list.find((each) => each.id === id);
  };
  const eventsOf = async (id: string) =>
    (await messagesIn(id))
      .sort((x, y) => x.seq - y.seq)
      .slice(1)
      .map((message) => {
        expect(message.kind).toBe("system");
        return groupEventSchema.parse(JSON.parse(message.payload));
      });

  const connect = async (session: Login) => {
    const socket = io(url, {
      auth: { token: session.accessToken },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    const profiles: User[] = [];
    socket.on("user:updated", (user: User) => profiles.push(user));
    socket.on("message:new", (_message, reply) => reply({ visible: true }));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return { socket, profiles };
  };
  const say = async (socket: Socket, conversationId: string) => {
    const input = { id: uuidv7(), conversationId, kind: "text", enc: 0, payload: "halo" };
    const reply = await socket.timeout(5000).emitWithAck("message:send", input);
    expect(sendReplySchema.parse(reply).ok).toBe(true);
  };

  /** File yang tidak boleh dipasang sebagai foto oleh `by`. */
  const refused = async (by: Login) => {
    const other = await login();
    return {
      "milik orang lain": await uploaded(other),
      "belum diunggah": (await reserve(by)).id,
      "terlalu besar": await uploaded(by, AVATAR_MAX + 1),
      "tidak ada": uuidv7(),
    };
  };

  describe("foto profil", () => {
    test("dipasang lalu dihapus dengan null; tepat AVATAR_MAX diterima", async () => {
      const a = await login();
      const id = await uploaded(a, AVATAR_MAX);
      expect((await setPhoto(a, id)).avatarKey).toBe(id);
      expect(await photoOf(a)).toBe(id);
      // Dikirim ulang tetap berhasil, dan kolom lain tidak menghapus fotonya.
      expect((await setPhoto(a, id)).avatarKey).toBe(id);
      expect((await patchMe(a, { name: "Ani" })).statusCode).toBe(200);
      expect(await photoOf(a)).toBe(id);
      expect((await setPhoto(a, null)).avatarKey).toBeNull();
      expect(await photoOf(a)).toBeNull();
    });

    test("file yang tidak sah ditolak tanpa mengubah apa pun", async () => {
      const a = await login();
      const own = await uploaded(a);
      await setPhoto(a, own);
      for (const [name, avatarKey] of Object.entries(await refused(a))) {
        const response = await patchMe(a, { avatarKey, name: "Ganti" });
        expect(response.statusCode, name).toBe(400);
      }
      const after = userSchema.parse((await call("GET", "/v1/me", a.accessToken)).json());
      expect(after).toMatchObject({ avatarKey: own, name: null });
    });

    test("paling banyak 30 perubahan per jam", async () => {
      const a = await login();
      await redis.set(`profile:${a.user.id}`, 29, "EX", 600);
      expect((await patchMe(a, { name: "Ani" })).statusCode).toBe(200);
      expectError(await patchMe(a, { avatarKey: null }), 429, "rate_limited");
      expect((await patchMe(a, { name: "Lain" })).statusCode).toBe(429);
      const b = await login();
      expect((await patchMe(b, { name: "Budi" })).statusCode).toBe(200);
      for (let i = 1; i < 30; i++)
        expect((await patchMe(b, { name: "Budi" })).statusCode).toBe(200);
      expect((await patchMe(b, { name: "Budi" })).statusCode).toBe(429);
    });

    test("boleh dibuka semua yang login selama dipakai; yang diganti atau dihapus 404", async () => {
      const [a, stranger] = [await login(), await login()];
      const first = await uploaded(a);
      expect(await readable(stranger, first)).toBe(404);
      await setPhoto(a, first);
      expect(await readable(a, first)).toBe(200);
      expect(await readable(stranger, first)).toBe(200);
      expectError(await call("GET", `/v1/files/${first}`), 401, "unauthorized");

      const second = await uploaded(a);
      await setPhoto(a, second);
      expect(await readable(stranger, first)).toBe(404);
      expect(await readable(a, first)).toBe(404);
      expect(await readable(stranger, second)).toBe(200);
      await setPhoto(a, null);
      expect(await readable(stranger, second)).toBe(404);
    });
  });

  describe("foto grup", () => {
    test("diganti dan dihapus admin: dicatat sebagai pesan sistem", async () => {
      const { a, b, id } = await group();
      const photo = await uploaded(a);
      expect(ok(await change(a, id, { avatarKey: photo }))).toMatchObject({
        avatarKey: photo,
        title: "Arisan",
        lastSeq: 2,
      });
      expect((await find(b, id))?.avatarKey).toBe(photo);
      expect(ok(await change(a, id, { avatarKey: null }))).toMatchObject({
        avatarKey: null,
        lastSeq: 3,
      });
      expect(await eventsOf(id)).toEqual([
        { type: "photo", isRemoved: false },
        { type: "photo", isRemoved: true },
      ]);
    });

    test("judul dan foto sekaligus dua pesan; nilai yang sama tanpa pesan", async () => {
      const { a, id } = await group();
      // Belum punya foto, jadi menghapusnya bukan perubahan.
      ok(await change(a, id, { avatarKey: null }));
      expect(await lastSeqOf(id)).toBe(1);

      const photo = await uploaded(a);
      ok(await change(a, id, { title: "Baru", avatarKey: photo }));
      expect(await eventsOf(id)).toEqual([
        { type: "renamed", title: "Baru" },
        { type: "photo", isRemoved: false },
      ]);
      expect(ok(await change(a, id, { title: "Baru", avatarKey: photo })).lastSeq).toBe(3);
      // Yang berubah salah satu saja.
      expect(ok(await change(a, id, { title: "Lain", avatarKey: photo })).lastSeq).toBe(4);
      expect(ok(await change(a, id, { title: "Lain" }))).toMatchObject({
        avatarKey: photo,
        lastSeq: 4,
      });
    });

    test("bukan admin 403, bukan anggota dan chat 1-on-1 404", async () => {
      const { a, b, id } = await group();
      const stranger = await login();
      expectError(await change(b, id, { avatarKey: await uploaded(b) }), 403, "forbidden");
      expectError(await change(b, id, { avatarKey: null }), 403, "forbidden");
      expectError(
        await change(stranger, id, { avatarKey: await uploaded(stranger) }),
        404,
        "not_found",
      );
      const direct = await openChat(a.accessToken, b.user.id);
      expectError(await change(a, direct.id, { avatarKey: await uploaded(a) }), 404, "not_found");
      expect(await lastSeqOf(id)).toBe(1);
      expect(await lastSeqOf(direct.id)).toBe(0);
    });

    test("file yang tidak sah ditolak, judulnya juga tidak berubah", async () => {
      const { a, id } = await group();
      for (const [name, avatarKey] of Object.entries(await refused(a))) {
        const response = await change(a, id, { title: "Ganti", avatarKey });
        expect(response.statusCode, name).toBe(400);
      }
      expect(await find(a, id)).toMatchObject({ title: "Arisan", avatarKey: null, lastSeq: 1 });
    });

    test("hanya anggota yang masih di grup yang bisa membukanya", async () => {
      const { a, b, id } = await group();
      const [d, stranger] = [await login(), await login()];
      const first = await uploaded(a);
      ok(await change(a, id, { avatarKey: first }));
      expect(await readable(b, first)).toBe(200);
      expect(await readable(stranger, first)).toBe(404);
      expect(await readable(d, first)).toBe(404);
      ok(
        await call("POST", `/v1/conversations/${id}/members`, a.accessToken, {
          userIds: [d.user.id],
        }),
      );
      expect(await readable(d, first)).toBe(200);

      await remove(a, id, b);
      expect(await readable(b, first)).toBe(404);
      expect(await readable(d, first)).toBe(200);

      const second = await uploaded(a);
      ok(await change(a, id, { avatarKey: second }));
      expect(await readable(d, first)).toBe(404);
      expect(await readable(a, first)).toBe(404);
      expect(await readable(d, second)).toBe(200);
      expect(await readable(b, second)).toBe(404);
    });

    test("yang sudah keluar melihat avatarKey null", async () => {
      const { a, b, id } = await group();
      const photo = await uploaded(a);
      ok(await change(a, id, { avatarKey: photo }));
      const sb = await connect(b);
      const update = new Promise<{ conversation: Conversation }>((resolve) =>
        sb.socket.once("conversation:updated", resolve),
      );
      await remove(a, id, b);
      expect((await update).conversation.avatarKey).toBeNull();
      expect((await find(b, id))?.avatarKey).toBeNull();
      expect((await find(a, id))?.avatarKey).toBe(photo);
    });
  });

  describe("user:updated", () => {
    test("ke perangkat sendiri dan teman chat, tidak ke orang asing atau chat kosong", async () => {
      const [a, b, m, empty, stranger] = [
        await login(),
        await login(),
        await login(),
        await login(),
        await login(),
      ];
      const direct = await openChat(a.accessToken, b.user.id);
      await openChat(a.accessToken, empty.user.id);
      ok(
        await call("POST", "/v1/conversations", a.accessToken, {
          type: "group",
          id: uuidv7(),
          title: "Arisan",
          memberIds: [m.user.id],
        }),
      );
      const sa = await connect(a);
      const own = [sa, await connect(await login("desktop", a.phone))];
      const friends = [await connect(b), await connect(m)];
      const others = [await connect(empty), await connect(stranger)];
      await say(sa.socket, direct.id);

      const photo = await uploaded(a);
      const user = await setPhoto(a, photo);
      await vi.waitFor(() => {
        for (const each of [...own, ...friends]) expect(each.profiles).toEqual([user]);
      });
      await settle();
      for (const each of others) expect(each.profiles).toEqual([]);
    });

    test("tidak dikirim ke atau dari anggota yang sudah keluar", async () => {
      const { a, b, id } = await group();
      await remove(a, id, b);
      const sa = await connect(a);
      const sb = await connect(b);

      await setPhoto(a, await uploaded(a));
      await vi.waitFor(() => expect(sa.profiles).toHaveLength(1));
      await settle();
      expect(sb.profiles).toEqual([]);

      await setPhoto(b, await uploaded(b));
      await vi.waitFor(() => expect(sb.profiles).toHaveLength(1));
      await settle();
      expect(sa.profiles).toHaveLength(1);
    });

    test("perubahan yang ditolak tidak disiarkan", async () => {
      const a = await login();
      const sa = await connect(a);
      expect((await patchMe(a, { avatarKey: uuidv7() })).statusCode).toBe(400);
      await settle();
      expect(sa.profiles).toEqual([]);
    });
  });

  test("removeUnusedFiles: foto yang dipakai tetap ada, yang sudah diganti dihapus", async () => {
    const { a, id } = await group();
    const [oldProfile, profile, oldGroup, groupPhoto] = [
      await uploaded(a),
      await uploaded(a),
      await uploaded(a),
      await uploaded(a),
    ];
    await setPhoto(a, oldProfile);
    await setPhoto(a, profile);
    ok(await change(a, id, { avatarKey: oldGroup }));
    ok(await change(a, id, { avatarKey: groupPhoto }));
    await database.db
      .update(files)
      .set({ createdAt: sql`now() - interval '8 days'` })
      .where(eq(files.ownerId, a.user.id));

    // Sama seperti di files.test.ts: dibatalkan, supaya file pengguna lain tidak ikut terhapus.
    const rollback = new Error("batalkan");
    await expect(
      database.db.transaction(async (tx) => {
        await removeUnusedFiles(tx as unknown as Database, storage);
        const left = await tx
          .select({ id: files.id })
          .from(files)
          .where(eq(files.ownerId, a.user.id));
        expect(left.map((row) => row.id).sort()).toEqual([profile, groupPhoto].sort());
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    for (const file of [profile, groupPhoto]) expect(await storage.sizeOf(file)).toBe(10);
    for (const file of [oldProfile, oldGroup]) expect(await storage.sizeOf(file)).toBeUndefined();
  });

  test("semua jawaban tidak boleh disimpan perangkat", async () => {
    const a = await login();
    const { id, target } = await reserve(a);
    const put = await app.inject({ method: "PUT", url: target, payload: Buffer.alloc(10) });
    await setPhoto(a, id);
    const link = await call("GET", `/v1/files/${id}`, a.accessToken);
    const responses = [
      put,
      link,
      await call("GET", "/v1/me", a.accessToken),
      await patchMe(a, { name: "Ani" }),
      await patchMe(a, {}),
      await call("GET", "/v1/me"),
      await call("GET", "/v1/conversations", a.accessToken),
      await call("GET", "/health"),
      await call("GET", "/tidak-ada"),
    ];
    for (const response of responses) expect(response.headers["cache-control"]).toBe("no-store");
    const file = await app.inject({
      method: "GET",
      url: downloadSchema.parse(link.json()).url,
    });
    expect(file.headers["cache-control"]).toBe("private, no-store");
  });
});
