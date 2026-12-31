import { readdir } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import {
  conversationSchema,
  downloadSchema,
  FILE_MAX,
  messagePageSchema,
  sealedSize,
  sendReplySchema,
  uploadSchema,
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
  filesFolder,
  hasServices,
  login,
  messagesIn,
  newMessage,
  openChat,
  redis,
  storage,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

const content = Buffer.from("isi foto tes \0\u0001\u0002 selesai");

describe.skipIf(!hasServices)("file", () => {
  useLogin();

  let url = "";
  const open: Socket[] = [];
  beforeAll(async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const socket of open.splice(0)) socket.close();
  });

  const ask = (by: Login, id: string, size = content.length) =>
    call("POST", "/v1/uploads", by.accessToken, { id, size });
  const urlFrom = async (by: Login, id: string, size = content.length) => {
    const response = await ask(by, id, size);
    expect(response.statusCode, response.body).toBe(200);
    return uploadSchema.parse(response.json()).url;
  };
  const put = (target: string, body: Buffer = content) =>
    app.inject({ method: "PUT", url: target, payload: body });
  const get = (target: string) => app.inject({ method: "GET", url: target });
  /** File yang sudah sampai dan belum dipakai pesan. */
  const uploaded = async (by: Login, body = content) => {
    const id = uuidv7();
    const target = (await urlFrom(by, id, body.length)) as string;
    expect((await put(target, body)).statusCode).toBe(204);
    return id;
  };
  const askDownload = (by: Login, id: string) => call("GET", `/v1/files/${id}`, by.accessToken);
  const readable = async (by: Login, id: string) => (await askDownload(by, id)).statusCode;
  const stored = async () => (await readdir(filesFolder)).sort();
  const fileRow = async (id: string) => {
    const [row] = await database.db.select().from(files).where(eq(files.id, id));
    return row;
  };

  const connect = async (session: Login) => {
    const socket = io(url, {
      auth: { token: session.accessToken },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    socket.on("message:new", (_message, reply) => reply({ visible: true }));
    return socket;
  };
  const photo = (conversationId: string, fileId: string) =>
    newMessage(conversationId, { kind: "image", fileId, payload: "foto" });
  const send = async (socket: Socket, input: object) =>
    sendReplySchema.parse(await socket.timeout(5000).emitWithAck("message:send", input));
  const sendPhoto = async (socket: Socket, by: Login, conversationId: string) => {
    const fileId = await uploaded(by);
    expect(await send(socket, await photo(conversationId, fileId))).toMatchObject({ ok: true });
    return fileId;
  };
  const chat = async () => {
    const a = await login();
    const b = await login();
    const { id } = await openChat(a.accessToken, b.user.id);
    return { a, b, id };
  };

  test("minta alamat lalu unggah; minta lagi setelah sampai menghasilkan null", async () => {
    const a = await login();
    const id = uuidv7();
    const first = await urlFrom(a, id);
    expect(first).toMatch(new RegExp(`^/v1/storage/${id}\\?`));
    // Belum sampai: diminta lagi tetap diberi alamat.
    expect(await urlFrom(a, id)).not.toBeNull();
    expect((await put(first as string)).statusCode).toBe(204);
    expect(await storage.sizeOf(id)).toBe(content.length);
    expect(await urlFrom(a, id)).toBeNull();
    expect(await fileRow(id)).toMatchObject({
      ownerId: a.user.id,
      size: content.length,
      messageId: null,
    });
  });

  test("ukuran di luar batas ditolak", async () => {
    const a = await login();
    for (const size of [0, sealedSize(FILE_MAX) + 1]) {
      expectError(await ask(a, uuidv7(), size), 400, "invalid_request");
    }
  });

  test("isi tidak sama dengan ukuran yang didaftarkan: ditolak, tidak ada sisa", async () => {
    const a = await login();
    const id = uuidv7();
    const target = (await urlFrom(a, id)) as string;
    const before = await stored();
    for (const body of [content.subarray(1), Buffer.concat([content, content]), Buffer.alloc(0)]) {
      expectError(await put(target, body), 400, "invalid_request");
    }
    expect(await stored()).toEqual(before);
    expect(await storage.sizeOf(id)).toBeUndefined();
  });

  test("unggahan terputus di tengah: tidak ada sisa, lalu bisa diulang", async () => {
    const a = await login();
    const id = uuidv7();
    const target = (await urlFrom(a, id)) as string;
    const before = await stored();
    const upload = request(`${url}${target}`, {
      method: "PUT",
      headers: { "content-length": content.length },
    });
    upload.on("error", () => {});
    upload.write(content.subarray(0, 5));
    await vi.waitFor(async () => expect((await stored()).length).toBe(before.length + 1));
    upload.destroy();
    await vi.waitFor(async () => expect(await stored()).toEqual(before));
    expect((await put(target)).statusCode).toBe(204);
  });

  test("alamat diubah tanda tangan, ID, ukuran, atau masa berlakunya: ditolak", async () => {
    const a = await login();
    const id = uuidv7();
    const target = (await urlFrom(a, id)) as string;
    const changed = (name: string, value: string) => {
      const next = new URL(target, url);
      next.searchParams.set(name, value);
      return next.pathname + next.search;
    };
    const { searchParams } = new URL(target, url);
    const expires = Number(searchParams.get("expires"));
    for (const wrong of [
      changed("signature", "x".repeat(43)),
      changed("signature", "pendek"),
      changed("expires", String(expires + 1000)),
      changed("size", String(content.length + 1)),
      target.replace(id, uuidv7()),
    ]) {
      expectError(await put(wrong), 403, "forbidden");
    }
    expect(await storage.sizeOf(id)).toBeUndefined();
  });

  test("alamat kedaluwarsa ditolak", async () => {
    const a = await login();
    const id = await uploaded(a);
    const upload = (await urlFrom(a, uuidv7())) as string;
    const download = await storage.downloadUrl(id);
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.now();
    vi.setSystemTime(now + 4 * 60_000);
    expect((await get(download)).statusCode).toBe(200);
    vi.setSystemTime(now + 6 * 60_000);
    expectError(await get(download), 403, "forbidden");
    vi.setSystemTime(now + 61 * 60_000);
    expectError(await put(upload), 403, "forbidden");
  });

  test("alamat unggah tidak bisa untuk mengunduh, dan sebaliknya", async () => {
    const a = await login();
    const id = uuidv7();
    const upload = (await urlFrom(a, id)) as string;
    expect((await put(upload)).statusCode).toBe(204);
    expectError(await get(upload), 403, "forbidden");
    expectError(await put(await storage.downloadUrl(id)), 403, "forbidden");
  });

  test("unduhan: octet-stream, lampiran, nosniff, isinya sama", async () => {
    const { a, b, id } = await chat();
    const fileId = await sendPhoto(await connect(a), a, id);
    const response = await askDownload(b, fileId);
    expect(response.statusCode).toBe(200);
    const got = await get(downloadSchema.parse(response.json()).url);
    expect(got.statusCode).toBe(200);
    expect(got.headers).toMatchObject({
      "content-type": "application/octet-stream",
      "content-disposition": "attachment",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "content-length": String(content.length),
    });
    expect(got.rawPayload.equals(content)).toBe(true);
    expectError(await get(await storage.downloadUrl(uuidv7())), 404, "not_found");
  });

  test("tanpa login ditolak", async () => {
    expectError(
      await call("POST", "/v1/uploads", undefined, { id: uuidv7(), size: 1 }),
      401,
      "unauthorized",
    );
    expectError(await call("GET", `/v1/files/${uuidv7()}`), 401, "unauthorized");
  });

  test("ID milik orang lain atau ukuran berbeda tidak bisa dipakai ulang", async () => {
    const a = await login();
    const b = await login();
    const id = await uploaded(a);
    expectError(await ask(b, id), 400, "invalid_request");
    expectError(await ask(a, id, content.length + 1), 400, "invalid_request");
    expect(await fileRow(id)).toMatchObject({ ownerId: a.user.id, size: content.length });
  });

  test("pesan foto ditolak: belum sampai, milik orang lain, atau sudah dipakai", async () => {
    const { a, b, id } = await chat();
    const sa = await connect(a);
    const sb = await connect(b);
    const refused = { ok: false, error: "invalid_request" };

    const missing = uuidv7();
    expect(await send(sa, await photo(id, missing))).toMatchObject(refused);
    await urlFrom(a, missing);
    expect(await send(sa, await photo(id, missing))).toMatchObject(refused);

    const fileId = await uploaded(a);
    expect(await send(sb, await photo(id, fileId))).toMatchObject(refused);
    expect(await messagesIn(id)).toHaveLength(0);

    const first = await photo(id, fileId);
    expect(await send(sa, first)).toMatchObject({ ok: true, seq: 1 });
    expect(await send(sa, await photo(id, fileId))).toMatchObject(refused);
    expect(await messagesIn(id)).toHaveLength(1);
    expect((await fileRow(fileId))?.messageId).toBe(first.id);
    // Kirim ulang pesan yang sama tetap berhasil.
    expect(await send(sa, first)).toMatchObject({ ok: true, seq: 1 });
    // Yang ditolak tidak memakan nomor urut.
    const next = await photo(id, await uploaded(a));
    expect(await send(sa, next)).toMatchObject({ ok: true, seq: 2 });
    const page = await call("GET", `/v1/conversations/${id}/messages`, b.accessToken);
    expect(messagePageSchema.parse(page.json()).messages.map((m) => m.kind)).toEqual([
      "image",
      "image",
    ]);
  });

  test.each(["video", "file", "voice"])(
    "pesan %s tersimpan dan diterima penerima",
    async (kind) => {
      const { a, b, id } = await chat();
      const sb = await connect(b);
      const arrived = new Promise<unknown>((resolve) => sb.once("message:new", resolve));
      const sa = await connect(a);
      const fileId = await uploaded(a);
      const input = { ...(await photo(id, fileId)), kind };
      expect(await send(sa, input)).toMatchObject({ ok: true, seq: 1 });
      expect(await arrived).toMatchObject({ id: input.id, kind, payload: input.payload });
      expect(await messagesIn(id)).toMatchObject([{ id: input.id, kind }]);
      expect((await fileRow(fileId))?.messageId).toBe(input.id);
      expect(await readable(b, fileId)).toBe(200);
    },
  );

  test("hak unduh: anggota chat boleh, orang luar tidak", async () => {
    const { a, b, id } = await chat();
    const c = await login();
    const fileId = await sendPhoto(await connect(a), a, id);
    expect(await readable(a, fileId)).toBe(200);
    expect(await readable(b, fileId)).toBe(200);
    expectError(await askDownload(c, fileId), 404, "not_found");
    expectError(await askDownload(a, uuidv7()), 404, "not_found");
  });

  test("file yang belum dipakai pesan tidak bisa diunduh, juga oleh pemiliknya", async () => {
    const a = await login();
    const b = await login();
    const fileId = await uploaded(a);
    expectError(await askDownload(a, fileId), 404, "not_found");
    expectError(await askDownload(b, fileId), 404, "not_found");
  });

  test("grup: hanya foto selama menjadi anggota", async () => {
    const [a, b, d] = [await login(), await login(), await login()];
    const created = await call("POST", "/v1/conversations", a.accessToken, {
      type: "group",
      id: uuidv7(),
      title: "Arisan",
      memberIds: [b.user.id],
    });
    const { id } = conversationSchema.parse(created.json());
    const members = `/v1/conversations/${id}/members`;
    const sa = await connect(a);

    const before = await sendPhoto(sa, a, id);
    const added = await call("POST", members, a.accessToken, { userIds: [d.user.id] });
    expect(added.statusCode).toBe(200);
    const between = await sendPhoto(sa, a, id);
    const removed = await call("DELETE", `${members}/${b.user.id}`, a.accessToken);
    expect(removed.statusCode).toBe(200);
    const after = await sendPhoto(sa, a, id);

    const access = (who: Login) =>
      Promise.all([before, between, after].map((file) => readable(who, file)));
    expect(await access(a)).toEqual([200, 200, 200]);
    expect(await access(b)).toEqual([200, 200, 404]);
    expect(await access(d)).toEqual([404, 200, 200]);
  });

  test("paling banyak 2000 file per hari", async () => {
    const a = await login();
    const id = uuidv7();
    await redis.set(`uploads:${a.user.id}`, 1999, "EX", 600);
    await urlFrom(a, id);
    const refused = uuidv7();
    expectError(await ask(a, refused), 429, "rate_limited");
    expect(await fileRow(refused)).toBeUndefined();
    // Yang sudah terdaftar boleh diminta lagi.
    expect(await urlFrom(a, id)).not.toBeNull();
  });

  test("paling banyak 2 GB per hari", async () => {
    const a = await login();
    await redis.set(`upload-bytes:${a.user.id}`, 2 * 1024 ** 3 - 10, "EX", 600);
    await urlFrom(a, uuidv7(), 10);
    const refused = uuidv7();
    expectError(await ask(a, refused, 1), 429, "rate_limited");
    expect(await fileRow(refused)).toBeUndefined();
  });

  test("ditolak karena kuota byte: yang lebih kecil dan masih muat tetap diterima", async () => {
    const a = await login();
    await redis.set(`upload-bytes:${a.user.id}`, 2 * 1024 ** 3 - 10, "EX", 600);
    expectError(await ask(a, uuidv7(), 11), 429, "rate_limited");
    await urlFrom(a, uuidv7(), 10);
  });

  test("removeUnusedFiles: hanya yang tidak terpakai dan lebih dari 7 hari", async () => {
    const { a, id } = await chat();
    const used = await sendPhoto(await connect(a), a, id);
    const [old, recent] = [await uploaded(a), await uploaded(a)];
    const age = (fileId: string, days: number) =>
      database.db
        .update(files)
        .set({ createdAt: sql`now() - make_interval(days => ${days})` })
        .where(eq(files.id, fileId));
    await age(used, 30);
    await age(old, 8);
    await age(recent, 6);

    // Database ini juga dipakai untuk pengembangan, jadi semuanya dibatalkan setelah diperiksa,
    // supaya file lama milik pengguna lain tidak ikut terhapus.
    const rollback = new Error("batalkan");
    const removed: string[] = [];
    await expect(
      database.db.transaction(async (tx) => {
        await removeUnusedFiles(tx as unknown as Database, {
          ...storage,
          async remove(fileId) {
            removed.push(fileId);
            await storage.remove(fileId);
          },
        });
        const left = await tx
          .select({ id: files.id })
          .from(files)
          .where(eq(files.ownerId, a.user.id));
        expect(left.map((row) => row.id).sort()).toEqual([used, recent].sort());
        throw rollback;
      }),
    ).rejects.toBe(rollback);

    expect(removed).toContain(old);
    expect(removed).not.toContain(used);
    expect(removed).not.toContain(recent);
    expect(await storage.sizeOf(old)).toBeUndefined();
    expect(await storage.sizeOf(used)).toBe(content.length);
    expect(await storage.sizeOf(recent)).toBe(content.length);
  });

  test("removeUnusedFiles: isinya gagal dihapus, catatannya tetap ada", async () => {
    const a = await login();
    const old = await uploaded(a);
    await database.db
      .update(files)
      .set({ createdAt: sql`now() - interval '8 days'` })
      .where(eq(files.id, old));
    const rollback = new Error("batalkan");
    await expect(
      database.db.transaction(async (tx) => {
        const failing = {
          ...storage,
          remove: async () => {
            throw new Error("penyimpanan mati");
          },
        };
        await expect(removeUnusedFiles(tx as unknown as Database, failing)).rejects.toThrow(
          "penyimpanan mati",
        );
        expect(await tx.select().from(files).where(eq(files.id, old))).toHaveLength(1);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });
});
