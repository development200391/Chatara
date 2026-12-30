import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import {
  conversationSchema,
  type Message,
  messagePageSchema,
  messageSchema,
  type PushNotice,
  sendReplySchema,
  uploadSchema,
} from "@chatara/shared";
import { eq } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { files } from "../src/db/schema.ts";
import {
  app,
  call,
  database,
  filesFolder,
  hasServices,
  login,
  messagesIn,
  openChat,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

const notices: { endpoint: string; notice: PushNotice }[] = [];
/** Waktu untuk kiriman yang seharusnya tidak ada. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const WAIT = { timeout: 3000, interval: 10 };
const content = Buffer.from("isi file tes");

describe.skipIf(!hasServices)("balas, edit, dan hapus", () => {
  useLogin({
    web: {
      key: "kunci-publik",
      send: async ({ endpoint }, notice) => {
        notices.push({ endpoint, notice });
        return "sent";
      },
    },
  });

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
    notices.length = 0;
  });

  const connect = async (session: Login) => {
    const socket = io(url, {
      auth: { token: session.accessToken },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    open.push(socket);
    const inbox: Message[] = [];
    inboxes.set(socket, inbox);
    socket.on("message:new", (message, reply) => {
      inbox.push(messageSchema.parse(message));
      reply({ visible: true });
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return socket;
  };
  const got = (socket: Socket) => inboxes.get(socket) as Message[];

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
  /** Kirim yang harus berhasil. Hasilnya ID dan seq pesannya. */
  const sent = async (socket: Socket, conversationId: string, extra: object = {}) => {
    const input = draft(conversationId, extra);
    const reply = await send(socket, input);
    if (!reply.ok) throw new Error(`gagal: ${reply.message}`);
    return { ...input, seq: reply.seq };
  };
  const refused = async (socket: Socket, conversationId: string, extra: object, error: string) =>
    expect(await send(socket, draft(conversationId, extra))).toMatchObject({ ok: false, error });
  const edit = (targetId: string, payload = "diubah") => ({ kind: "edit", targetId, payload });
  const remove = (targetId: string) => ({ kind: "delete", targetId, payload: "" });

  const chat = async () => {
    const a = await login("web");
    const b = await login("web");
    const { id } = await openChat(a.accessToken, b.user.id);
    return { a, b, id, sa: await connect(a), sb: await connect(b) };
  };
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
  const history = async (by: Login, id: string) => {
    const response = await call("GET", `/v1/conversations/${id}/messages`, by.accessToken);
    return messagePageSchema.parse(response.json()).messages;
  };
  const payloads = async (id: string) =>
    (await messagesIn(id)).sort((x, y) => x.seq - y.seq).map((each) => each.payload);

  const uploaded = async (by: Login) => {
    const id = uuidv7();
    const input = { id, size: content.length };
    const response = await call("POST", "/v1/uploads", by.accessToken, input);
    const target = uploadSchema.parse(response.json()).url as string;
    const put = await app.inject({ method: "PUT", url: target, payload: content });
    expect(put.statusCode).toBe(204);
    return id;
  };
  const download = async (by: Login, id: string) =>
    (await call("GET", `/v1/files/${id}`, by.accessToken)).statusCode;
  const rowsOf = (id: string) => database.db.select().from(files).where(eq(files.id, id));

  test("balas: target harus pesan biasa di percakapan itu", async () => {
    const { a, b, id, sa, sb } = await chat();
    const other = await openChat(a.accessToken, (await login()).user.id);
    const elsewhere = await sent(sa, other.id);
    const first = await sent(sb, id);
    const changed = await sent(sb, id, edit(first.id));
    const gone = await sent(sb, id);
    const removal = await sent(sb, id, remove(gone.id));
    const { id: groupId } = await (async () => {
      const response = await call("POST", "/v1/conversations", a.accessToken, {
        type: "group",
        id: uuidv7(),
        title: "Arisan",
        memberIds: [b.user.id],
      });
      return conversationSchema.parse(response.json());
    })();
    const [system] = await history(a, groupId);

    for (const targetId of [elsewhere.id, uuidv7(), changed.id, removal.id]) {
      await refused(sa, id, { targetId }, "invalid_request");
    }
    await refused(sa, groupId, { targetId: system?.id }, "invalid_request");

    // Pesan orang lain dan yang sudah dihapus boleh dibalas.
    await sent(sa, id, { targetId: first.id });
    await sent(sa, id, { targetId: gone.id });
    expect((await history(b, id)).slice(-2).map((each) => each.targetId)).toEqual([
      first.id,
      gone.id,
    ]);
  });

  test("edit dan delete: hanya pengirim, hanya teks yang diedit, sekali hapus", async () => {
    const { a, id, sa, sb } = await chat();
    const text = await sent(sa, id);
    const fileId = await uploaded(a);
    const photo = await sent(sa, id, { kind: "image", fileId, payload: "foto" });

    await refused(sb, id, edit(text.id), "invalid_request");
    await refused(sb, id, remove(text.id), "invalid_request");
    await refused(sa, id, edit(photo.id), "invalid_request");
    expect(await payloads(id)).toEqual(["halo", "foto"]);

    await sent(sa, id, edit(text.id, "satu"));
    await sent(sa, id, edit(text.id, "dua"));
    await sent(sa, id, remove(text.id));
    await refused(sa, id, edit(text.id), "invalid_request");
    await refused(sa, id, remove(text.id), "invalid_request");
    expect(await payloads(id)).toEqual(["", "foto", "", "", ""]);
  });

  test("yang sudah keluar dari grup: not_found", async () => {
    const { b, id } = await group();
    const sb = await connect(b);
    const own = await sent(sb, id);
    const url = `/v1/conversations/${id}/members/${b.user.id}`;
    expect((await call("DELETE", url, b.accessToken)).statusCode).toBeLessThan(300);
    await refused(sb, id, edit(own.id), "not_found");
    await refused(sb, id, remove(own.id), "not_found");
    expect((await payloads(id))[1]).toBe("halo");
  });

  test("dikirim ulang: seq sama, disiarkan sekali", async () => {
    const { id, sa, sb } = await chat();
    const text = await sent(sa, id);
    for (const change of [edit(text.id), remove(text.id)]) {
      const input = draft(id, change);
      const first = await send(sa, input);
      expect(await send(sa, input)).toEqual(first);
    }
    await settle();
    expect(got(sb).map((each) => each.kind)).toEqual(["text", "edit", "delete"]);
  });

  test("delete: pesan dan editannya kosong, balasannya utuh", async () => {
    const { b, id, sa, sb } = await chat();
    const text = await sent(sa, id);
    await sent(sa, id, edit(text.id, "rahasia"));
    await sent(sb, id, { targetId: text.id, payload: "balasan" });
    await sent(sa, id, remove(text.id));
    expect(await payloads(id)).toEqual(["", "", "balasan", ""]);
    expect((await history(b, id)).map((each) => each.payload)).toEqual(["", "", "balasan", ""]);
    expect((await history(b, id)).map((each) => each.targetId)).toEqual([
      null,
      text.id,
      text.id,
      text.id,
    ]);
  });

  test("delete pesan file: tidak bisa diunduh, baris dan isinya hilang", async () => {
    const { a, b, id, sa } = await chat();
    const fileId = await uploaded(a);
    const photo = await sent(sa, id, { kind: "image", fileId, payload: "foto" });
    expect(await download(b, fileId)).toBe(200);

    await sent(sa, id, remove(photo.id));
    await vi.waitFor(async () => expect(await rowsOf(fileId)).toEqual([]), WAIT);
    await vi.waitFor(async () => expect(await readdir(filesFolder)).not.toContain(fileId), WAIT);
    expect(await download(b, fileId)).toBe(404);
    expect(await download(a, fileId)).toBe(404);
  });

  test("delete: file yang juga dipakai sebagai foto profil tetap ada", async () => {
    const { a, b, id, sa } = await chat();
    const fileId = await uploaded(a);
    const photo = await sent(sa, id, { kind: "image", fileId, payload: "foto" });
    const profile = await call("PATCH", "/v1/me", a.accessToken, { avatarKey: fileId });
    expect(profile.statusCode, profile.body).toBe(200);

    await sent(sa, id, remove(photo.id));
    await settle();
    expect(await rowsOf(fileId)).toMatchObject([{ messageId: null }]);
    expect(await readdir(filesFolder)).toContain(fileId);
    expect(await download(b, fileId)).toBe(200);
  });

  const add = async (by: Login, id: string, who: Login) => {
    const body = { userIds: [who.user.id] };
    const response = await call("POST", `/v1/conversations/${id}/members`, by.accessToken, body);
    expect(response.statusCode, response.body).toBe(200);
  };
  /** Isi edit ini menurut `socket`, begitu sampai. */
  const live = async (socket: Socket, editId: string) => {
    await vi.waitFor(() => expect(got(socket).map((each) => each.id)).toContain(editId), WAIT);
    return got(socket).find((each) => each.id === editId)?.payload;
  };
  const fetched = async (by: Login, id: string, editId: string) =>
    (await history(by, id)).find((each) => each.id === editId)?.payload;

  test("anggota baru menerima edit pesan lama tanpa isi", async () => {
    const { a, b, id } = await group();
    const [sa, sb] = [await connect(a), await connect(b)];
    const old = await sent(sa, id, { payload: "rahasia lama" });
    const d = await login();
    const sd = await connect(d);
    await add(a, id, d);
    const later = await sent(sa, id);

    const hidden = await sent(sa, id, edit(old.id, "rahasia diperbaiki"));
    expect(await live(sd, hidden.id)).toBe("");
    expect(await live(sb, hidden.id)).toBe("rahasia diperbaiki");
    expect(await fetched(d, id, hidden.id)).toBe("");
    expect(await fetched(b, id, hidden.id)).toBe("rahasia diperbaiki");
    // Nomornya tetap ada, jadi urutannya tidak berlubang.
    expect((await history(d, id)).map((each) => each.seq).at(-1)).toBe(hidden.seq);

    const shown = await sent(sa, id, edit(later.id, "terlihat"));
    expect(await live(sd, shown.id)).toBe("terlihat");
    expect(await fetched(d, id, shown.id)).toBe("terlihat");
  });

  test("yang dimasukkan lagi tidak menerima isi edit pesan lama", async () => {
    const { a, c, id } = await group();
    const sa = await connect(a);
    const old = await sent(sa, id);
    const url = `/v1/conversations/${id}/members/${c.user.id}`;
    expect((await call("DELETE", url, c.accessToken)).statusCode).toBeLessThan(300);
    await add(a, id, c);
    const sc = await connect(c);

    const changed = await sent(sa, id, edit(old.id, "rahasia"));
    expect(await live(sc, changed.id)).toBe("");
    expect(await fetched(c, id, changed.id)).toBe("");
  });

  test("edit dan delete sampai ke anggota lain, tanpa notifikasi", async () => {
    const { a, b, id, sa, sb } = await chat();
    const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
    const keys = { p256dh: "A".repeat(87), auth: "A".repeat(22) };
    const target = { type: "web", endpoint, keys };
    expect((await call("PUT", "/v1/push", b.accessToken, target)).statusCode).toBe(204);
    sb.close();
    const other = await connect(await login("web", b.phone));
    const mine = await connect(await login("web", a.phone));
    const count = () => notices.filter((each) => each.endpoint === endpoint).length;

    const text = await sent(sa, id);
    await vi.waitFor(() => expect(count()).toBe(1), WAIT);
    await sent(sa, id, edit(text.id));
    await sent(sa, id, remove(text.id));
    await vi.waitFor(() => expect(got(other)).toHaveLength(3), WAIT);
    await settle();
    expect(got(other).map((each) => [each.kind, each.targetId])).toEqual([
      ["text", null],
      ["edit", text.id],
      ["delete", text.id],
    ]);
    expect(got(mine)).toHaveLength(3);
    expect(count()).toBe(1);
  });
});
