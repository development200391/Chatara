import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type {
  ClientEvents,
  Conversation,
  ErrorCode,
  MemberReceipt,
  Message,
  MessagesQuery,
  NewMessage,
  Person,
  Receipt,
  SendReply,
  ServerEvents,
  User,
} from "@chatara/shared";
import { newMessageSchema, sealedSize } from "@chatara/shared";
import { Server, type Socket } from "socket.io";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiFailure } from "../src/api.ts";
import { type ChatApi, createChatClient } from "../src/client.ts";
import { type Attachment, type NewAttachment, packFile, unpackFile } from "../src/file.ts";
import { createId } from "../src/id.ts";
import type { Keyring } from "../src/keyring.ts";
import { createGroup } from "../src/newGroup.ts";
import { unannouncedIn } from "../src/rules.ts";
import type { LocalMessage } from "../src/store.ts";
import { packText, unpackText } from "../src/text.ts";
import type { FileTransport } from "../src/transfers.ts";
import * as devices from "./devices.ts";
import { fakeCipher, unwrap, wrap } from "./fakeCipher.ts";
import { memoryStore } from "./memoryStore.ts";
import { uid } from "./uid.ts";

const ME = crypto.randomUUID();
const OTHER = crypto.randomUUID();
/** Cukup untuk jeda sambung ulang Socket.IO dan jeda percobaan ulang klien. */
const memberOf = (id: string, avatarKey: string | null = null) => ({
  id,
  phone: "+6281200000001",
  name: "Budi",
  about: null,
  avatarKey,
  role: "member" as "member" | "left",
  deliveredSeq: 0,
  readSeq: 0,
});
const WAIT = { timeout: 6000, interval: 10 };
const until = (check: () => void | Promise<void>) => vi.waitFor(check, WAIT);

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Behavior {
  /** Balasan gagal, tanpa menyimpan. */
  reject?: ErrorCode | undefined;
  /** Dipanggil setelah disimpan. `false` berarti ack tidak dikirim. */
  stored?: (message: Message, socket: Socket) => boolean;
}

async function fakeServer(pageSize = 50) {
  const http = createServer();
  const io = new Server<ClientEvents, ServerEvents>(http);
  const chats = new Map<string, { info: Conversation; messages: Message[] }>();
  const state = {
    /** Versi daftar perangkat. `message:send` dengan versi lain ditolak. */
    roster: "v1",
    rejectHandshake: false,
    tokens: [] as unknown[],
    connections: 0,
    sockets: new Set<Socket>(),
    /** Semua `message:send` yang datang, termasuk kiriman ulang. */
    received: [] as NewMessage[],
    queries: [] as MessagesQuery[],
    behave: (_message: NewMessage): Behavior => ({}),
    /** Jawaban klien atas `message:new`. */
    answers: [] as { visible: boolean }[],
    /** Semua `receipt:send` yang datang. */
    receipts: [] as Receipt[],
    /** Semua `presence:active` dan `typing` yang datang. */
    active: [] as boolean[],
    typing: [] as string[],
  };
  const answer = (status: { visible: boolean }) => state.answers.push(status);

  const open = (
    lastMessages = 0,
    members: Conversation["members"] = [memberOf(ME), memberOf(OTHER)],
  ) => {
    const info: Conversation = {
      id: crypto.randomUUID(),
      type: "direct",
      title: null,
      avatarKey: null,
      lastSeq: 0,
      joinedSeq: 0,
      members,
      isBlocked: false,
    };
    chats.set(info.id, { info, messages: [] });
    for (let i = 0; i < lastMessages; i++) add(info.id);
    return { ...info };
  };
  const chatOf = (id: string) => {
    const chat = chats.get(id);
    if (!chat) throw new Error("percakapan tidak ada");
    return chat;
  };
  /**
   * Menyimpan tanpa memberi tahu klien. ID yang sama mengembalikan pesan lama. Tanpa `enc`,
   * `payload` adalah isi aslinya dan dikunci di sini.
   */
  const add = (
    conversationId: string,
    input: Partial<NewMessage> = {},
    senderId: string = OTHER,
  ): Message => {
    const chat = chatOf(conversationId);
    const id = input.id ?? createId();
    const known = chat.messages.find((message) => message.id === id);
    if (known) return known;
    const seq = ++chat.info.lastSeq;
    const message: Message = {
      id,
      conversationId,
      seq,
      senderId,
      kind: input.kind ?? "text",
      targetId: input.targetId ?? null,
      enc: 1,
      payload: wireOf(input, seq),
      createdAt: new Date().toISOString(),
    };
    chat.messages.push(message);
    return message;
  };

  function wireOf({ enc, kind, payload }: Partial<NewMessage>, seq: number) {
    if (enc === 1) return payload as string;
    // Isi yang sudah dihapus dikosongkan server. Perintah hapusnya sendiri tetap terkunci.
    if (kind === "delete") return wrap("");
    return payload === "" ? "" : wrap(payload ?? packText(`pesan ${seq}`));
  }

  io.use((socket, next) => {
    state.tokens.push(socket.handshake.auth.token);
    next(state.rejectHandshake ? new Error("unauthorized") : undefined);
  });
  io.on("connection", (socket) => {
    state.connections++;
    state.sockets.add(socket);
    socket.on("disconnect", () => state.sockets.delete(socket));
    socket.on("receipt:send", (receipt) => state.receipts.push(receipt));
    socket.on("presence:active", (isActive) => state.active.push(isActive));
    socket.on("typing", (conversationId) => state.typing.push(conversationId));
    socket.on("message:send", (input, reply: (result: SendReply) => void) => {
      state.received.push(input);
      newMessageSchema.parse(input);
      const { reject, stored } = state.behave(input);
      if (reject) return reply({ ok: false, error: reject, message: reject });
      if (input.roster !== state.roster) {
        return reply({ ok: false, error: "conflict", message: "conflict" });
      }
      const message = add(input.conversationId, input, ME);
      // Seperti server asli, isi pesan yang dihapus ikut dikosongkan.
      const chat = chatOf(input.conversationId);
      if (input.kind === "delete") {
        const erased = chat.messages.find((each) => each.id === input.targetId);
        if (erased) erased.payload = "";
      }
      if (stored?.(message, socket) === false) return;
      reply({ ok: true, seq: message.seq, createdAt: message.createdAt });
    });
  });

  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => io.close());

  const listConversations = async () => [...chats.values()].map(({ info }) => ({ ...info }));
  const listMessages = async (conversationId: string, query: MessagesQuery) => {
    state.queries.push(query);
    const { after, before } = query;
    const all = chatOf(conversationId).messages;
    if (after !== undefined) {
      const rest = all.filter((m) => m.seq > after);
      return { messages: rest.slice(0, pageSize), hasMore: rest.length > pageSize };
    }
    const rest = all.filter((m) => before === undefined || m.seq < before);
    return { messages: rest.slice(-pageSize), hasMore: rest.length > pageSize };
  };

  /** Catatan dari server sendiri, yang memang tidak terkunci. */
  const note = (conversationId: string) => {
    const message = add(conversationId);
    return Object.assign(message, { kind: "system", enc: 0, payload: unwrap(message.payload) });
  };

  return {
    state,
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    api: {
      listConversations,
      listMessages,
      requestUpload: async (id: string, _size: number): Promise<string | null> => `unggah/${id}`,
      requestDownload: async (id: string) => `unduh/${id}`,
    },
    open,
    add,
    note,
    messages: (id: string) => chatOf(id).messages,
    /** Meniru server yang dipulihkan dari cadangan: pesan setelah `seq` hilang. */
    rewind: (id: string, seq: number) => {
      chatOf(id).info.lastSeq = seq;
      chatOf(id).messages.splice(seq);
    },
    /** Seperti server asli: satu per satu, supaya tiap klien bisa menjawab. */
    /** Kabar bahwa ada kiriman kunci di kotak masuk. */
    envelopes: () => {
      for (const socket of state.sockets) socket.emit("envelopes:new");
    },
    emit: (message: Message) => {
      for (const socket of state.sockets) socket.emit("message:new", message, answer);
    },
    update: (conversation: Conversation, messages: Message[]) => {
      for (const socket of state.sockets) {
        socket.emit("conversation:updated", { conversation, messages });
      }
    },
    receipt: (receipt: MemberReceipt) => {
      for (const socket of state.sockets) socket.emit("receipt:new", receipt);
    },
    typing: (conversationId: string, userId: string) => {
      for (const socket of state.sockets) socket.emit("typing", { conversationId, userId });
    },
    updateUser: (user: Person) => {
      for (const socket of state.sockets) socket.emit("user:updated", user);
    },
    /** Jaringan putus: Socket.IO di klien menyambung lagi sendiri. */
    drop: () => {
      for (const socket of state.sockets) socket.conn.close();
    },
    /** Server yang memutus: klien harus menyambung sendiri. */
    kick: () => {
      for (const socket of state.sockets) socket.disconnect(true);
    },
  };
}

type FakeServer = Awaited<ReturnType<typeof fakeServer>>;

const secret = { key: "A".repeat(43), digest: "" };
/** Sidik jari tiruan: ikut berubah kalau file atau kuncinya berubah. */
const digestOf = (id: string, key: string) =>
  createHash("sha256")
    .update(id + key)
    .digest("base64")
    .replace(/=+$/, "");

/** Unggahan langsung berhasil, kecuali `upload` diganti. */
function fakeFiles() {
  const files = {
    uploaded: [] as string[],
    removed: [] as string[],
    removedPhotos: [] as string[],
    /** Kunci yang dipakai tiap kali mengunci, termasuk yang lalu gagal. */
    keys: [] as string[],
    upload: async (_id: string, _signal: AbortSignal): Promise<void> => {},
  };
  const transport: FileTransport = {
    async upload({ id, secret }, url, { signal }) {
      if (secret) files.keys.push(secret.key);
      // Tanpa alamat tidak ada yang diunggah.
      if (url !== null) {
        await files.upload(id, signal);
        files.uploaded.push(id);
      }
      return secret ? digestOf(id, secret.key) : "";
    },
    async download() {},
    async remove(id) {
      files.removed.push(id);
    },
    async removePhoto(id) {
      files.removedPhotos.push(id);
    },
  };
  return { files, transport };
}

function setup(
  server: FakeServer,
  isVisible = () => true,
  store = memoryStore(ME),
  onUnseenMessage?: (message: Message) => void,
  syncKeys: Keyring["sync"] = async () => {},
  keyState: Pick<Keyring, "state" | "subscribe"> = {
    state: () => "ready",
    subscribe: () => () => {},
  },
) {
  const { cipher, state: sealing } = fakeCipher(() => server.state.roster);
  const { files, transport } = fakeFiles();
  const online: boolean[] = [];
  const renewals: boolean[] = [];
  const profiles: User[] = [];
  let tokens = 0;
  const api: ChatApi = {
    ...server.api,
    async accessToken(renew) {
      renewals.push(renew);
      return `token-${++tokens}`;
    },
  };
  const client = createChatClient({
    url: server.url,
    userId: ME,
    api,
    store,
    files: transport,
    // Klien hanya memanggil `sync`. Sisanya diuji di keyring.test.ts.
    keyring: { sync: syncKeys, ...keyState } as Keyring,
    cipher,
    onOnlineChange: (value) => online.push(value),
    onProfileChange: (user) => profiles.push(user),
    isVisible,
    onUnseenMessage,
  });
  cleanups.push(() => client.stop());

  const texts = (id: string) => store.view(id).map((m) => unpackText(m.payload));
  const statuses = (id: string) => store.view(id).map((m) => m.status);
  const seqs = (id: string) => store.view(id).map((m) => m.seq);
  const connect = async () => {
    client.start();
    await until(() => expect(online.at(-1)).toBe(true));
  };
  /** Menunggu sinkron awal selesai untuk percakapan ini. */
  const synced = (id: string, seq: number) =>
    until(async () => expect((await store.getConversation(id))?.syncedSeq).toBe(seq));
  return {
    client,
    cipher,
    sealing,
    store,
    files,
    online,
    renewals,
    profiles,
    texts,
    statuses,
    seqs,
    connect,
    synced,
  };
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const names = (from: number, to: number) => range(from, to).map((i) => `pesan ${i}`);

describe("createChatClient", () => {
  test("10 pesan sebelum tersambung: terkirim urut, tidak dobel", async () => {
    const server = await fakeServer();
    const chat = server.open();
    const me = setup(server);
    await me.store.saveConversations([chat]);
    for (const text of names(1, 10)) await me.client.send(chat.id, text);
    expect(me.statuses(chat.id)).toEqual(Array(10).fill("pending"));
    expect(server.state.received).toHaveLength(0);

    await me.connect();
    await until(() => expect(me.statuses(chat.id)).toEqual(Array(10).fill("sent")));
    expect(me.texts(chat.id)).toEqual(names(1, 10));
    expect(me.seqs(chat.id)).toEqual(range(1, 10));
    expect(server.messages(chat.id).map((m) => unpackText(unwrap(m.payload)))).toEqual(
      names(1, 10),
    );
    expect(server.state.received).toHaveLength(10);
  });

  test("diputus sebelum ack: tetap satu pesan, urutan benar", async () => {
    const server = await fakeServer();
    const chat = server.open();
    let cut = true;
    server.state.behave = () => ({
      stored: (_message, socket) => {
        if (!cut) return true;
        cut = false;
        socket.conn.close();
        return false;
      },
    });
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.client.send(chat.id, "satu");
    await me.client.send(chat.id, "dua");
    await me.connect();

    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
    expect(server.state.connections).toBe(2);
    expect(me.texts(chat.id)).toEqual(["satu", "dua"]);
    expect(me.seqs(chat.id)).toEqual([1, 2]);
    expect(server.messages(chat.id)).toHaveLength(2);
  });

  test("ack tidak pernah dijawab: setelah 10 detik sambung ulang dan kirim lagi", async () => {
    const server = await fakeServer();
    const chat = server.open();
    let silent = true;
    server.state.behave = () => ({
      stored: () => {
        const answer = !silent;
        silent = false;
        return answer;
      },
    });
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    await me.client.send(chat.id, "halo");

    // Sinkron tidak berjalan lagi tanpa sambungan ulang, jadi statusnya hanya bisa dari ack.
    await vi.waitFor(() => expect(me.statuses(chat.id)).toEqual(["sent"]), {
      timeout: 15_000,
      interval: 50,
    });
    expect(server.state.connections).toBe(2);
    expect(server.messages(chat.id)).toHaveLength(1);
    expect(me.online).toEqual([true, false, true]);
  }, 20_000);

  test("rate_limited dan internal dicoba lagi, urutan tetap", async () => {
    const server = await fakeServer();
    const chat = server.open();
    const errors: ErrorCode[] = ["rate_limited", "internal"];
    server.state.behave = () => ({ reject: errors.shift() });
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.client.send(chat.id, "satu");
    await me.client.send(chat.id, "dua");
    await me.connect();

    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
    expect(server.state.received.map((m) => unpackText(unwrap(m.payload)))).toEqual([
      "satu",
      "satu",
      "satu",
      "dua",
    ]);
    expect(me.seqs(chat.id)).toEqual([1, 2]);
  });

  test.each<ErrorCode>(["invalid_request", "not_found", "forbidden"])(
    "%s: failed, berikutnya terkirim, resend mengirim ulang",
    async (error) => {
      const server = await fakeServer();
      const chat = server.open();
      let refuse = true;
      server.state.behave = (m) => ({
        reject: refuse && unpackText(unwrap(m.payload)) === "buruk" ? error : undefined,
      });
      const me = setup(server);
      await me.store.saveConversations([chat]);
      await me.client.send(chat.id, "buruk");
      await me.client.send(chat.id, "baik");
      await me.connect();

      await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "failed"]));
      expect(me.texts(chat.id)).toEqual(["baik", "buruk"]);
      expect(server.state.received).toHaveLength(2);

      refuse = false;
      const failed = me.store.view(chat.id)[1];
      await me.client.resend(failed as LocalMessage);
      await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
      expect(server.state.received).toHaveLength(3);
      expect(server.state.received[2]?.id).toBe(failed?.id);
    },
  );

  test("message:new melompat: yang terlewat diambil", async () => {
    const server = await fakeServer(3);
    const chat = server.open(2);
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 2);

    for (let i = 3; i < 10; i++) server.add(chat.id);
    server.emit(server.add(chat.id));
    await me.synced(chat.id, 10);
    expect(me.texts(chat.id)).toEqual(names(1, 10));
    expect(me.seqs(chat.id)).toEqual(range(1, 10));
  });

  test("message:new dijawab sesuai terlihat atau tidak, pesannya tetap diterima", async () => {
    const server = await fakeServer();
    const chat = server.open();
    let visible = true;
    const me = setup(server, () => visible);
    await me.store.saveConversations([chat]);
    await me.connect();

    server.emit(server.add(chat.id));
    await until(() => expect(server.state.answers).toEqual([{ visible: true }]));
    visible = false;
    server.emit(server.add(chat.id));
    await until(() =>
      expect(server.state.answers).toEqual([{ visible: true }, { visible: false }]),
    );
    await me.synced(chat.id, 2);
    expect(me.texts(chat.id)).toEqual(["pesan 1", "pesan 2"]);
  });

  test("onUnseenMessage: hanya pesan orang lain selama tidak terlihat", async () => {
    const server = await fakeServer();
    const chat = server.open();
    let visible = true;
    const unseen: string[] = [];
    const me = setup(
      server,
      () => visible,
      memoryStore(ME),
      (message) => unseen.push(message.id),
    );
    await me.store.saveConversations([chat]);
    await me.connect();

    const seen = server.add(chat.id);
    server.emit(seen);
    await me.synced(chat.id, 1);
    visible = false;
    server.emit(server.add(chat.id, {}, ME));
    server.emit(server.add(chat.id, { kind: "edit", targetId: seen.id }));
    server.emit(server.add(chat.id, { kind: "delete", targetId: seen.id }));
    // Pesan terakhir sekaligus penanda bahwa yang sebelumnya sudah diproses.
    const last = server.add(chat.id);
    server.emit(last);
    await until(() => expect(unseen).toContain(last.id));
    expect(unseen).toEqual([last.id]);
  });

  test("onUnseenMessage dari chat baru: menunggu percakapannya tersimpan", async () => {
    const server = await fakeServer();
    const store = memoryStore(ME);
    const known: boolean[] = [];
    const me = setup(
      server,
      () => false,
      store,
      async ({ conversationId }) =>
        known.push((await store.getConversation(conversationId)) !== undefined),
    );
    await me.connect();

    const chat = server.open();
    server.emit(server.add(chat.id));
    await me.synced(chat.id, 1);
    await until(() => expect(known).toEqual([true]));
  });

  test("message:new percakapan baru: muncul beserta pesannya", async () => {
    const server = await fakeServer();
    const first = server.open(1);
    const me = setup(server);
    await me.connect();
    await me.synced(first.id, 1);

    const chat = server.open();
    server.emit(server.add(chat.id));
    await me.synced(chat.id, 1);
    expect(await me.store.getConversation(chat.id)).toMatchObject({ lastSeq: 1, hasOlder: false });
    expect(me.texts(chat.id)).toEqual(["pesan 1"]);
    expect(me.statuses(chat.id)).toEqual(["sent"]);
  });

  test("pesan selama terputus diambil, lebih dari satu halaman", async () => {
    const server = await fakeServer(3);
    const chat = server.open(2);
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 2);

    server.drop();
    await until(() => expect(me.online.at(-1)).toBe(false));
    for (let i = 3; i <= 12; i++) server.add(chat.id);
    server.state.queries.length = 0;

    await me.synced(chat.id, 12);
    expect(me.texts(chat.id)).toEqual(names(1, 12));
    expect(server.state.queries).toEqual([{ after: 2 }, { after: 5 }, { after: 8 }, { after: 11 }]);
    expect(me.online).toEqual([true, false, true]);
  });

  test("loadOlder sampai habis, dua panggilan bersamaan aman", async () => {
    const server = await fakeServer(3);
    const chat = server.open(10);
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 10);
    expect(me.seqs(chat.id)).toEqual(range(8, 10));
    server.state.queries.length = 0;

    await Promise.all([me.client.loadOlder(chat.id), me.client.loadOlder(chat.id)]);
    expect(me.seqs(chat.id)).toEqual(range(2, 10));
    await me.client.loadOlder(chat.id);
    expect(me.seqs(chat.id)).toEqual(range(1, 10));
    expect(me.texts(chat.id)).toEqual(names(1, 10));
    expect((await me.store.getConversation(chat.id))?.hasOlder).toBe(false);
    await me.client.loadOlder(chat.id);
    expect(server.state.queries).toEqual([{ before: 8 }, { before: 5 }, { before: 2 }]);
  });

  test("handshake ditolak: dicoba lagi dengan token baru", async () => {
    const server = await fakeServer();
    server.state.rejectHandshake = true;
    const me = setup(server);
    me.client.start();
    await until(() => expect(server.state.tokens.length).toBeGreaterThanOrEqual(1));
    expect(me.renewals[0]).toBe(false);
    await until(() => expect(server.state.tokens.length).toBeGreaterThanOrEqual(2));
    expect(me.renewals[1]).toBe(true);
    expect(me.online).toEqual([]);

    server.state.rejectHandshake = false;
    await until(() => expect(me.online).toEqual([true]));
    expect(me.renewals.slice(1).every(Boolean)).toBe(true);
    expect(server.state.tokens.at(-1)).toBe(`token-${me.renewals.length}`);
  });

  test("diputus server dua kali, lalu jaringan putus: selalu tersambung lagi", async () => {
    const server = await fakeServer();
    const me = setup(server);
    await me.connect();
    for (const count of [2, 3]) {
      server.kick();
      await until(() => expect(server.state.connections).toBe(count));
      await until(() => expect(me.online.at(-1)).toBe(true));
    }
    expect(me.renewals).toEqual([false, true, true]);

    server.drop();
    await until(() => expect(server.state.connections).toBe(4));
    await until(() => expect(me.online).toEqual([true, false, true, false, true, false, true]));
    expect(me.renewals.at(-1)).toBe(false);
  });

  test("sama lewat message:new dan ack: tersimpan sekali", async () => {
    const server = await fakeServer();
    const chat = server.open();
    server.state.behave = () => ({
      stored: (message, socket) => {
        socket.emit("message:new", message, () => {});
        return true;
      },
    });
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    await me.client.send(chat.id, "halo");
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));

    // Sekali lagi setelah ack, lalu penanda supaya diketahui keduanya sudah diproses.
    server.emit(server.messages(chat.id)[0] as Message);
    server.emit(server.add(chat.id));
    await me.synced(chat.id, 2);
    expect(me.texts(chat.id)).toEqual(["halo", "pesan 2"]);
    expect(me.seqs(chat.id)).toEqual([1, 2]);
  });

  test("stop saat tersambung: tidak menyambung atau mengirim lagi", async () => {
    const server = await fakeServer();
    const chat = server.open();
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    me.client.stop();
    expect(me.online).toEqual([true, false]);
    await until(() => expect(server.state.sockets.size).toBe(0));
    await me.client.send(chat.id, "tertahan");
    await passRetryDelay();

    expect(server.state.connections).toBe(1);
    expect(server.state.received).toHaveLength(0);
    expect(me.renewals).toEqual([false]);
    expect(me.statuses(chat.id)).toEqual(["pending"]);
    expect(me.online).toEqual([true, false]);
  });

  test("stop saat menunggu percobaan ulang: berhenti", async () => {
    const server = await fakeServer();
    server.state.rejectHandshake = true;
    const me = setup(server);
    const timers = vi.spyOn(globalThis, "setTimeout");
    cleanups.push(() => timers.mockRestore());
    me.client.start();
    // Jeda 1000 ms dipasang klien begitu penolakan diterima.
    await until(() => expect(timers.mock.calls.some(([, ms]) => ms === 1000)).toBe(true));
    me.client.stop();
    await passRetryDelay();
    expect(me.renewals).toEqual([false]);
    expect(me.online).toEqual([]);
  });
});

/**
 * Menunggu klien pembanding, yang ditolak server lain, mencoba ulang. Itu terjadi setelah jeda
 * percobaan ulang pertama, jadi klien yang sudah berhenti pasti sudah mencoba kalau masih akan.
 */
async function passRetryDelay() {
  const server = await fakeServer();
  server.state.rejectHandshake = true;
  setup(server).client.start();
  await until(() => expect(server.state.tokens.length).toBeGreaterThanOrEqual(2));
}

describe("conversation:updated", () => {
  /** Server dengan satu chat berisi satu pesan, dan klien yang sudah sinkron. */
  async function joined() {
    const server = await fakeServer();
    const chat = server.open(1);
    let failures = 0;
    const me = setup({
      ...server,
      api: {
        ...server.api,
        async listMessages(conversationId, query) {
          if (failures > 0) {
            failures--;
            throw new Error("server sibuk");
          }
          return server.api.listMessages(conversationId, query);
        },
      },
    });
    await me.connect();
    await me.synced(chat.id, 1);
    server.state.queries.length = 0;
    const renamed = (lastSeq: number) => ({ ...chat, title: "Baru", lastSeq });
    const fail = () => {
      failures = 1;
    };
    return { server, chat, me, renamed, fail };
  }

  test("percakapan dan pesannya disimpan tanpa bertanya ke server", async () => {
    const { server, chat, me, renamed } = await joined();
    server.update(renamed(2), [server.note(chat.id)]);
    await me.synced(chat.id, 2);
    expect((await me.store.getConversation(chat.id))?.title).toBe("Baru");
    expect(me.texts(chat.id)).toEqual(names(1, 2));
    expect(server.state.queries).toEqual([]);
  });

  test("teks tidak terkunci dari server tidak diterima", async () => {
    const { server, chat, me, renamed } = await joined();
    // Diubah di server, karena pesan biasa diambil lewat sinkron.
    Object.assign(server.add(chat.id), { enc: 0, payload: packText("palsu") });
    server.update(renamed(2), []);
    await me.synced(chat.id, 2);
    // Tersimpan sebagai pesan terkunci, jadi isinya tidak ditampilkan.
    expect(me.store.view(chat.id).map((m) => m.enc)).toEqual([0, 1]);
  });

  test.each([
    ["edit", packText("palsu")],
    ["delete", ""],
  ] as const)("%s tidak terkunci dari server tidak berlaku", async (kind, payload) => {
    const { server, chat, me, renamed } = await joined();
    const targetId = server.messages(chat.id)[0]?.id as string;
    const added = server.add(chat.id, { kind, targetId });
    Object.assign(added, { enc: 0, payload });
    server.update(renamed(2), []);
    await me.synced(chat.id, 2);
    expect(me.texts(chat.id)).toEqual(["pesan 1"]);
    expect(me.store.view(chat.id)[0]?.isEdited).toBeFalsy();
  });

  test("delete terkunci yang asli mengosongkan isi di store", async () => {
    const { server, chat, me, renamed } = await joined();
    const targetId = server.messages(chat.id)[0]?.id as string;
    const erase = vi.spyOn(me.store, "erase");
    server.update(renamed(2), [server.add(chat.id, { kind: "delete", targetId })]);
    await me.synced(chat.id, 2);
    expect(erase).toHaveBeenCalledTimes(1);
    expect(me.store.view(chat.id).map((m) => m.payload)).toEqual([""]);
    expect(server.state.queries).toEqual([{ after: 1 }]);
  });

  test("pesan melompat: yang terlewat diambil dari server", async () => {
    const { server, chat, me, renamed } = await joined();
    server.add(chat.id);
    server.update(renamed(3), [server.add(chat.id)]);
    await me.synced(chat.id, 3);
    expect(me.texts(chat.id)).toEqual(names(1, 3));
    expect(server.state.queries).toEqual([{ after: 1 }]);
  });

  test("grup yang belum dikenal di perangkat ikut muncul", async () => {
    const { server, me } = await joined();
    const group = { ...server.open(), type: "group" as const, title: "Arisan" };
    const message = server.add(group.id);
    server.update({ ...group, lastSeq: 1 }, [message]);
    await me.synced(group.id, 1);
    expect(await me.store.getConversation(group.id)).toMatchObject({ title: "Arisan" });
    expect(me.texts(group.id)).toEqual(["pesan 1"]);
  });

  test("gagal mengambil: pulih lewat sinkron ulang", async () => {
    const { server, chat, me, renamed, fail } = await joined();
    fail();
    server.add(chat.id);
    server.update(renamed(3), [server.add(chat.id)]);
    await me.synced(chat.id, 3);
    expect(me.texts(chat.id)).toEqual(names(1, 3));
  });
});

describe("sinkron banyak percakapan", () => {
  /** 12 percakapan berisi satu pesan. `before` berjalan di setiap permintaan pesan. */
  async function twelve(before: (conversationId: string) => Promise<void>) {
    const server = await fakeServer();
    const chats = range(1, 12).map(() => server.open(1));
    const requests: string[] = [];
    const me = setup({
      ...server,
      api: {
        ...server.api,
        async listMessages(conversationId, query) {
          requests.push(conversationId);
          await before(conversationId);
          return server.api.listMessages(conversationId, query);
        },
      },
    });
    const allSynced = () => Promise.all(chats.map((chat) => me.synced(chat.id, 1)));
    return { chats, requests, me, allSynced };
  }

  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

  test("paling banyak 5 permintaan bersamaan, semuanya tersimpan", async () => {
    let running = 0;
    let peak = 0;
    const { chats, requests, me, allSynced } = await twelve(async () => {
      peak = Math.max(peak, ++running);
      await pause();
      running--;
    });
    await me.connect();
    await allSynced();

    expect(peak).toBe(5);
    expect(requests).toHaveLength(12);
    for (const chat of chats) expect(me.texts(chat.id)).toEqual(["pesan 1"]);
  });

  test("satu gagal: yang lain tetap tersimpan, yang gagal dicoba sampai berhasil", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    cleanups.push(() => process.off("unhandledRejection", unhandled));
    let broken: string | undefined;
    let failures = 2;
    const { chats, requests, me, allSynced } = await twelve(async (conversationId) => {
      broken ??= conversationId;
      await pause();
      if (conversationId === broken && failures > 0) {
        failures--;
        throw new Error("server sibuk");
      }
    });
    await me.connect();
    await allSynced();

    for (const chat of chats) {
      expect(me.texts(chat.id)).toEqual(["pesan 1"]);
      const count = requests.filter((id) => id === chat.id).length;
      expect(count).toBe(chat.id === broken ? 3 : 1);
    }
    expect(unhandled).not.toHaveBeenCalled();
  }, 10_000);
});

describe("kirim foto", () => {
  const photo = (): NewAttachment => ({
    kind: "image",
    id: createId(),
    size: 1000,
    mime: "image/jpeg",
    width: 800,
    height: 600,
    preview: "AAAA",
  });

  /** Unggahan yang ditahan sampai `release`, dan gagal kalau dibatalkan. */
  function gate(files: ReturnType<typeof fakeFiles>["files"]) {
    const waiting = new Map<string, { release: () => void; signal: AbortSignal }>();
    files.upload = (id, signal) =>
      new Promise<void>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("dibatalkan")));
        waiting.set(id, { release: resolve, signal });
      });
    const started = (id: string) => until(() => expect(waiting.has(id)).toBe(true));
    const release = async (id: string) => {
      await started(id);
      waiting.get(id)?.release();
    };
    return { waiting, started, release };
  }

  async function ready() {
    const server = await fakeServer();
    const chat = server.open();
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    await me.synced(chat.id, 0);
    const sentFiles = () =>
      server.state.received.map((m) => m.fileId ?? unpackText(unwrap(m.payload)));
    return { server, chat, me, sentFiles };
  }

  const base = () => ({ id: createId(), size: 1000 });
  const video = (): NewAttachment => ({
    ...base(),
    kind: "video",
    mime: "video/mp4",
    width: 800,
    height: 600,
    preview: "AAAA",
    duration: 5,
  });
  const voice = (): NewAttachment => ({
    ...base(),
    kind: "voice",
    mime: "audio/webm",
    duration: 3,
  });
  const document = (): NewAttachment => ({ ...base(), kind: "file", name: "laporan.pdf" });

  test.each([
    ["image", photo],
    ["video", video],
    ["voice", voice],
    ["file", document],
  ])("sendFile %s: kind dan fileId terkirim, isinya utuh", async (kind, make) => {
    const { server, chat, me } = await ready();
    const one = make();
    await me.client.sendFile(chat.id, one);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(me.files.uploaded).toEqual([one.id]);
    expect(server.state.received).toMatchObject([{ kind, fileId: one.id }]);
    expect(JSON.parse(unwrap(server.state.received[0]?.payload ?? "")).file).not.toHaveProperty(
      "kind",
    );
    const key = me.files.keys[0] as string;
    expect(unpackFile(me.store.view(chat.id)[0] as LocalMessage)).toEqual({
      ...one,
      secret: { key, digest: digestOf(one.id, key) },
    });
  });

  test("key dan digest hanya ada di isi yang dikunci", async () => {
    const server = await fakeServer();
    const requests: unknown[][] = [];
    server.api.requestUpload = async (...request) => {
      requests.push(request);
      return "unggah";
    };
    const chat = server.open();
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    const one = photo();
    await me.client.sendFile(chat.id, one);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));

    const key = me.files.keys[0] as string;
    const digest = digestOf(one.id, key);
    const { payload, ...open } = server.state.received[0] as NewMessage;
    expect(JSON.parse(unwrap(payload)).file.secret).toEqual({ key, digest });
    expect(requests).toEqual([[one.id, sealedSize(one.size)]]);
    for (const hidden of [key, digest]) {
      expect(JSON.stringify([open, requests])).not.toContain(hidden);
    }
  });

  test("unggahan putus lalu dicoba lagi: kuncinya sama", async () => {
    const { server, chat, me } = await ready();
    let failures = 1;
    me.files.upload = async () => {
      if (failures-- > 0) throw new Error("terputus");
    };
    await me.client.sendFile(chat.id, photo());
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    const [first, second] = me.files.keys;
    expect(me.files.keys).toEqual([first, first]);
    expect(second).toBeDefined();
    const sent = unwrap(server.state.received[0]?.payload ?? "");
    expect(JSON.parse(sent).file.secret.key).toBe(first);
  });

  test("dua file memakai kunci berbeda, walau isinya sama", async () => {
    const { chat, me } = await ready();
    const one = photo();
    await me.client.sendFile(chat.id, one);
    await me.client.sendFile(chat.id, { ...one, id: createId() });
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
    expect(new Set(me.files.keys).size).toBe(2);
  });

  test.each([
    ["video", video],
    ["file", document],
  ])("%s yang masih diunggah tidak menahan foto sesudahnya", async (_kind, make) => {
    const { chat, me, sentFiles } = await ready();
    const { release } = gate(me.files);
    const [big, one] = [make(), photo()];
    await me.client.sendFile(chat.id, big);
    await me.client.sendFile(chat.id, one);
    await release(one.id);
    await until(() => expect(sentFiles()).toEqual([one.id]));
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "uploading"]));

    await release(big.id);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
    expect(sentFiles()).toEqual([one.id, big.id]);
  });

  test("foto dan pesan suara tetap berurutan", async () => {
    const { chat, me, sentFiles } = await ready();
    const { release, started } = gate(me.files);
    const all = [voice(), photo(), voice()] as const;
    for (const each of all) await me.client.sendFile(chat.id, each);
    await started(all[0].id);
    await release(all[2].id);
    await release(all[1].id);
    await until(() => expect(me.statuses(chat.id)).toEqual(["uploading", "pending", "pending"]));
    await me.client.send(chat.id, "penanda");
    await until(() => expect(sentFiles()).toEqual(["penanda"]));

    await release(all[0].id);
    await until(() => expect(me.statuses(chat.id)).toEqual(Array(4).fill("sent")));
    expect(sentFiles()).toEqual(["penanda", ...all.map((each) => each.id)]);
  });

  test("diunggah dulu, baru dikirim dengan fileId", async () => {
    const { server, chat, me } = await ready();
    const { release, started } = gate(me.files);
    const one = photo();
    await me.client.sendFile(chat.id, one);
    await started(one.id);
    expect(me.statuses(chat.id)).toEqual(["uploading"]);
    expect(server.state.received).toEqual([]);

    await release(one.id);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(me.files.uploaded).toEqual([one.id]);
    expect(server.state.received).toMatchObject([{ kind: "image", fileId: one.id }]);
    expect(unpackFile(me.store.view(chat.id)[0] as LocalMessage)).toMatchObject(one);
  });

  test("sudah sampai di penyimpanan: tidak diunggah lagi, langsung dikirim", async () => {
    const server = await fakeServer();
    server.api.requestUpload = async () => null;
    const chat = server.open();
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    await me.client.sendFile(chat.id, photo());
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(me.files.uploaded).toEqual([]);
    // Digest tetap dihitung dengan kunci pesannya.
    const sent = unpackFile(me.store.view(chat.id)[0] as LocalMessage);
    expect(sent?.secret.digest).toBe(digestOf(sent?.id ?? "", sent?.secret.key ?? ""));
  });

  test("teks yang ditulis setelah foto tidak menunggu foto", async () => {
    const { chat, me, sentFiles } = await ready();
    const { release } = gate(me.files);
    const one = photo();
    await me.client.sendFile(chat.id, one);
    await me.client.send(chat.id, "duluan");
    await until(() => expect(sentFiles()).toEqual(["duluan"]));
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "uploading"]));

    await release(one.id);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
    expect(sentFiles()).toEqual(["duluan", one.id]);
  });

  test("beberapa foto tetap berurutan walau yang kedua selesai duluan", async () => {
    const { chat, me, sentFiles } = await ready();
    const { release, started } = gate(me.files);
    const [one, two] = [photo(), photo()];
    await me.client.sendFile(chat.id, one);
    await me.client.sendFile(chat.id, two);
    await started(one.id);
    await release(two.id);
    await until(() => expect(me.statuses(chat.id)).toEqual(["uploading", "pending"]));
    // Teks sesudahnya terkirim, jadi antreannya sudah berjalan dan foto kedua tetap menunggu.
    await me.client.send(chat.id, "penanda");
    await until(() => expect(sentFiles()).toEqual(["penanda"]));

    await release(one.id);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent", "sent"]));
    expect(sentFiles()).toEqual(["penanda", one.id, two.id]);
  });

  test.each([
    ["jaringan putus", new Error("terputus")],
    ["server tidak terjangkau", new ApiFailure("offline", "offline")],
    ["kesalahan server", new ApiFailure("internal", "rusak")],
  ])("unggahan gagal karena %s: dicoba lagi", async (_name, error) => {
    const { chat, me, sentFiles } = await ready();
    let failures = 1;
    me.files.upload = async () => {
      if (failures > 0) {
        failures--;
        throw error;
      }
    };
    const one = photo();
    await me.client.sendFile(chat.id, one);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(sentFiles()).toEqual([one.id]);
    expect(failures).toBe(0);
  });

  test.each(["rate_limited", "invalid_request"] as const)(
    "%s: failed tanpa dicoba lagi, lalu bisa dikirim ulang",
    async (code) => {
      const server = await fakeServer();
      let requests = 0;
      let refuse = true;
      server.api.requestUpload = async (id) => {
        requests++;
        if (refuse) throw new ApiFailure(code, code);
        return `unggah/${id}`;
      };
      const chat = server.open();
      const me = setup(server);
      await me.store.saveConversations([chat]);
      await me.connect();
      const one = photo();
      await me.client.sendFile(chat.id, one);
      await until(() => expect(me.statuses(chat.id)).toEqual(["failed"]));
      expect(requests).toBe(1);
      expect(server.state.received).toEqual([]);

      refuse = false;
      const failed = me.store.view(chat.id)[0] as LocalMessage;
      const { key } = unpackFile(failed)?.secret ?? { key: "" };
      await me.client.resend(failed);
      await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
      expect(server.state.received).toMatchObject([{ fileId: one.id }]);
      const sent = unwrap(server.state.received[0]?.payload ?? "");
      expect(JSON.parse(sent).file.secret).toEqual({ key, digest: digestOf(one.id, key) });
    },
  );

  test("discard saat diunggah: unggahan dibatalkan, pesan dan filenya dihapus", async () => {
    const { chat, me, sentFiles } = await ready();
    const { waiting, started, release } = gate(me.files);
    const [one, two] = [photo(), photo()];
    await me.client.sendFile(chat.id, one);
    await me.client.sendFile(chat.id, two);
    await started(one.id);
    await me.client.discard(me.store.view(chat.id)[0] as LocalMessage);
    expect(waiting.get(one.id)?.signal.aborted).toBe(true);
    expect(me.files.removed).toEqual([one.id]);
    expect(me.store.view(chat.id)).toHaveLength(1);
    await until(() => expect(me.client.transfers.progressOf(one.id)).toBeUndefined());

    // Foto berikutnya tidak tertahan oleh yang dibatalkan.
    await release(two.id);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(sentFiles()).toEqual([two.id]);
  });

  test("discard: yang gagal terhapus beserta filenya, yang sudah terkirim tidak", async () => {
    const { chat, me } = await ready();
    const one = photo();
    await me.client.sendFile(chat.id, one);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    await me.client.discard(me.store.view(chat.id)[0] as LocalMessage);
    expect(me.files.removed).toEqual([]);
    expect(me.statuses(chat.id)).toEqual(["sent"]);

    me.files.upload = async () => {
      throw new ApiFailure("not_found", "hilang");
    };
    const two = photo();
    await me.client.sendFile(chat.id, two);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "failed"]));
    await me.client.discard(me.store.view(chat.id)[1] as LocalMessage);
    expect(me.files.removed).toEqual([two.id]);
    expect(me.statuses(chat.id)).toEqual(["sent"]);
  });

  test("belum terkirim saat aplikasi ditutup: dilanjutkan oleh klien baru", async () => {
    const server = await fakeServer();
    const chat = server.open();
    const first = setup(server);
    const { waiting, started } = gate(first.files);
    await first.store.saveConversations([chat]);
    await first.connect();
    const one = photo();
    await first.client.sendFile(chat.id, one);
    await started(one.id);
    first.client.stop();
    expect(waiting.get(one.id)?.signal.aborted).toBe(true);
    expect(first.statuses(chat.id)).toEqual(["uploading"]);

    const second = setup(server, () => true, first.store);
    await second.connect();
    await until(() => expect(second.statuses(chat.id)).toEqual(["sent"]));
    expect(second.files.uploaded).toEqual([one.id]);
    expect(server.state.received).toMatchObject([{ fileId: one.id }]);
  });
});

describe("foto", () => {
  const person = (id: string, avatarKey: string | null): User => ({
    id,
    phone: "+6281200000001",
    name: "Budi",
    about: null,
    avatarKey,
  });
  const member = (id: string, avatarKey: string | null) => ({
    ...person(id, avatarKey),
    role: "member" as "member" | "left",
    deliveredSeq: 0,
    readSeq: 0,
  });
  const photosOf = async (store: ReturnType<typeof memoryStore>, id: string) => {
    const known = await store.getConversation(id);
    return [known?.avatarKey, ...(known?.members.map((each) => each.avatarKey) ?? [])];
  };

  test("user:updated: profil tersimpan, foto lama dihapus dari perangkat", async () => {
    const server = await fakeServer();
    const chat = {
      ...server.open(),
      members: [member(ME, uid("saya-1")), member(OTHER, uid("budi-1"))],
    };
    const me = setup(server);
    await me.store.saveConversations([chat]);
    // Server palsu tidak punya daftar anggota, jadi sinkron awal tidak boleh menimpanya.
    server.api.listConversations = async () => [];
    const offline = setup({ ...server, api: { ...server.api } }, () => true, me.store);
    await offline.connect();

    server.updateUser(person(OTHER, uid("budi-2")));
    await until(() => expect(offline.files.removedPhotos).toEqual([uid("budi-1")]));
    expect(await photosOf(me.store, chat.id)).toEqual([null, uid("saya-1"), uid("budi-2")]);
    // Profil orang lain tidak mengubah profil sendiri.
    expect(offline.profiles).toEqual([]);

    server.updateUser(person(ME, null));
    await until(() => expect(offline.files.removedPhotos).toEqual([uid("budi-1"), uid("saya-1")]));
    expect(offline.profiles).toEqual([person(ME, null)]);
  });

  test("user:updated saat daftar sedang diambil: diambil ulang, foto baru tetap", async () => {
    const server = await fakeServer();
    const chat = { ...server.open(), members: [member(ME, null), member(OTHER, uid("budi-1"))] };
    const newer = {
      ...chat,
      title: "Terbaru",
      members: [member(ME, null), member(OTHER, uid("budi-2"))],
    };
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    server.api.listConversations = async () => {
      if (++calls > 1) return [newer];
      await held;
      return [{ ...chat, title: "Lama" }];
    };
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    await until(() => expect(calls).toBe(1));

    server.updateUser(person(OTHER, uid("budi-2")));
    await until(() => expect(me.files.removedPhotos).toEqual([uid("budi-1")]));
    release();
    // Menunggu daftarnya tersimpan, yang mana pun yang dipakai.
    await until(async () => expect((await me.store.getConversation(chat.id))?.title).toBeTruthy());
    expect(await photosOf(me.store, chat.id)).toEqual([null, null, uid("budi-2")]);
    expect(calls).toBe(2);
    expect(me.files.removedPhotos).toEqual([uid("budi-1")]);
  });

  test("foto grup diganti lewat conversation:updated: yang lama dihapus", async () => {
    const server = await fakeServer();
    const chat = { ...server.open(), avatarKey: uid("grup-1") };
    server.api.listConversations = async () => [];
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();

    server.update({ ...chat, avatarKey: uid("grup-2") }, []);
    await until(() => expect(me.files.removedPhotos).toEqual([uid("grup-1")]));
    await me.client.addConversation({ ...chat, avatarKey: null });
    expect(me.files.removedPhotos).toEqual([uid("grup-1"), uid("grup-2")]);
  });

  test("foto yang diganti selama terputus dihapus saat sinkron", async () => {
    const server = await fakeServer();
    const chat = { ...server.open(), avatarKey: uid("grup-1") };
    server.api.listConversations = async () => [{ ...chat, avatarKey: uid("grup-2") }];
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    await until(() => expect(me.files.removedPhotos).toEqual([uid("grup-1")]));
  });

  test("uploadPhoto: diunggah dulu, baru dipasang", async () => {
    const server = await fakeServer();
    const me = setup(server);
    const attached: string[][] = [];
    await me.client.uploadPhoto({ id: uid("f1"), size: 10 }, async (id) => {
      attached.push([id, ...me.files.uploaded]);
    });
    expect(attached).toEqual([[uid("f1"), uid("f1")]]);
    expect(me.files.removedPhotos).toEqual([]);
  });

  test("uploadPhoto gagal diunggah: tidak dipasang, filenya dihapus", async () => {
    const server = await fakeServer();
    const me = setup(server);
    me.files.upload = async () => {
      throw new Error("jaringan putus");
    };
    const attach = vi.fn(async () => {});
    await expect(me.client.uploadPhoto({ id: uid("f1"), size: 10 }, attach)).rejects.toThrow(
      "jaringan putus",
    );
    expect(attach).not.toHaveBeenCalled();
    expect(me.files.removedPhotos).toEqual([uid("f1")]);
  });

  test("uploadPhoto gagal dipasang: filenya dihapus", async () => {
    const server = await fakeServer();
    const me = setup(server);
    const attach = async () => {
      throw new ApiFailure("rate_limited", "Terlalu sering");
    };
    await expect(me.client.uploadPhoto({ id: uid("f1"), size: 10 }, attach)).rejects.toThrow(
      "Terlalu sering",
    );
    expect(me.files.removedPhotos).toEqual([uid("f1")]);
  });
});

describe("centang", () => {
  const member = (id: string, seq = 0, role: "member" | "left" = "member") => ({
    id,
    phone: "+6281200000001",
    name: id,
    about: null,
    avatarKey: null,
    role,
    deliveredSeq: seq,
    readSeq: seq,
  });
  const both = (seq = 0) => [member(ME, seq), member(OTHER)];
  const delivered = (conversationId: string, seq: number) => ({
    conversationId,
    type: "delivered",
    seq,
  });
  const read = (conversationId: string, seq: number) => ({ conversationId, type: "read", seq });
  const ownOf = async (store: ReturnType<typeof memoryStore>, id: string) =>
    (await store.getConversation(id))?.members.find((each) => each.id === ME);
  /** Menunggu kabar yang seharusnya tidak ada. */
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 500));

  test("pesan orang lain dikabarkan sampai, pesan sendiri dari perangkat lain tidak", async () => {
    const server = await fakeServer();
    const chat = server.open(0, both());
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 0);

    server.emit(server.add(chat.id, {}, ME));
    await me.synced(chat.id, 1);
    server.emit(server.add(chat.id));
    await until(() => expect(server.state.receipts).toEqual([delivered(chat.id, 2)]));
  });

  test("pesan yang diambil lewat sinkron dikabarkan sampai", async () => {
    const server = await fakeServer();
    const chat = server.open(2, both());
    const me = setup(server);
    await me.connect();
    await until(() => expect(server.state.receipts).toEqual([delivered(chat.id, 2)]));
  });

  test("yang sudah tercatat di server tidak dikirim lagi", async () => {
    const server = await fakeServer();
    const chat = server.open(2, both(2));
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 2);
    await settle();
    expect(server.state.receipts).toEqual([]);
  });

  test("markRead: disimpan dulu baru dikirim, dan hanya sekali", async () => {
    const server = await fakeServer();
    const chat = server.open(2, both());
    const store = memoryStore(ME);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const save = store.saveReceipts;
    store.saveReceipts = async (receipts) => {
      await held;
      await save(receipts);
    };
    const me = setup(server, () => true, store);
    await me.connect();
    await until(() => expect(server.state.receipts).toHaveLength(1));
    server.state.receipts.length = 0;

    const marking = me.client.markRead(chat.id);
    await settle();
    expect(server.state.receipts).toEqual([]);
    release();
    await marking;
    await until(() => expect(server.state.receipts).toEqual([read(chat.id, 2)]));
    expect(await ownOf(store, chat.id)).toMatchObject({ deliveredSeq: 2, readSeq: 2 });

    await me.client.markRead(chat.id);
    await me.client.markRead("tidak-ada");
    await settle();
    expect(server.state.receipts).toHaveLength(1);
  });

  test.each(["member", "left"] as const)(
    "dibaca saat offline (%s): disimpan, lalu dikirim saat sinkron",
    async (role) => {
      const server = await fakeServer();
      const chat = server.open(2, [member(ME, 0, role), member(OTHER)]);
      const me = setup(server);
      await me.store.saveConversations([chat]);
      await me.store.saveNewer(chat.id, { messages: server.messages(chat.id), hasMore: false });

      await me.client.markRead(chat.id);
      expect(await ownOf(me.store, chat.id)).toMatchObject({ readSeq: 2 });
      await me.connect();
      // "read" sudah mencakup "delivered".
      await until(() => expect(server.state.receipts).toEqual([read(chat.id, 2)]));
      // Tidak ada yang tertahan di antrean Socket.IO untuk dikirim dua kali.
      await settle();
      expect(server.state.receipts).toHaveLength(1);
    },
  );

  test("beberapa pesan beruntun dikabarkan sekali, dengan seq terbesar", async () => {
    const server = await fakeServer();
    const chat = server.open(0, both());
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 0);

    for (let i = 0; i < 3; i++) server.emit(server.add(chat.id));
    await me.synced(chat.id, 3);
    await settle();
    expect(server.state.receipts).toEqual([delivered(chat.id, 3)]);
  });

  test("pesan yang langsung dibaca hanya dikabarkan read", async () => {
    const server = await fakeServer();
    const chat = server.open(0, both());
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 0);

    server.emit(server.add(chat.id));
    await me.synced(chat.id, 1);
    await me.client.markRead(chat.id);
    await settle();
    expect(server.state.receipts).toEqual([read(chat.id, 1)]);
  });

  test("dibaca sampai 2 lalu datang pesan 3: read 2 dan delivered 3", async () => {
    const server = await fakeServer();
    const chat = server.open(2, both());
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 2);

    await me.client.markRead(chat.id);
    server.emit(server.add(chat.id));
    await me.synced(chat.id, 3);
    await settle();
    expect(server.state.receipts).toEqual([read(chat.id, 2), delivered(chat.id, 3)]);
  });

  test("stop: kabar yang masih ditampung tidak dikirim", async () => {
    const server = await fakeServer();
    const chat = server.open(0, both());
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 0);
    const timers = vi.spyOn(globalThis, "setTimeout");
    cleanups.push(() => timers.mockRestore());

    server.emit(server.add(chat.id));
    await vi.waitFor(() => expect(timers.mock.calls.some(([, ms]) => ms === 250)).toBe(true), {
      interval: 1,
    });
    me.client.stop();
    await settle();
    expect(server.state.receipts).toEqual([]);
  });

  test("receipt:new tersimpan", async () => {
    const server = await fakeServer();
    const chat = server.open(1, both());
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 1);

    server.receipt({ conversationId: chat.id, userId: OTHER, type: "read", seq: 1 });
    await until(async () =>
      expect((await me.store.getConversation(chat.id))?.members[1]).toMatchObject({
        deliveredSeq: 1,
        readSeq: 1,
      }),
    );
  });

  test("receipt:new beruntun disimpan lewat satu panggilan", async () => {
    const server = await fakeServer();
    const chat = server.open(3, both());
    const store = memoryStore(ME);
    const save = vi.spyOn(store, "saveReceipts");
    const me = setup(server, () => true, store);
    await me.connect();
    await me.synced(chat.id, 3);

    for (let seq = 1; seq <= 3; seq++) {
      server.receipt({ conversationId: chat.id, userId: OTHER, type: "read", seq });
    }
    await until(async () =>
      expect((await store.getConversation(chat.id))?.members[1]).toMatchObject({ readSeq: 3 }),
    );
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toHaveLength(3);
  });

  test("stop: receipt:new yang masih ditampung tidak disimpan", async () => {
    const server = await fakeServer();
    const chat = server.open(1, both());
    const store = memoryStore(ME);
    const save = vi.spyOn(store, "saveReceipts");
    const me = setup(server, () => true, store);
    await me.connect();
    await me.synced(chat.id, 1);
    // Berhenti tepat setelah kabarnya sampai, sebelum jeda penampungan habis.
    const timers = vi.spyOn(globalThis, "setTimeout");
    cleanups.push(() => timers.mockRestore());

    server.receipt({ conversationId: chat.id, userId: OTHER, type: "read", seq: 1 });
    await vi.waitFor(() => expect(timers.mock.calls.some(([, ms]) => ms === 100)).toBe(true), {
      interval: 1,
    });
    me.client.stop();
    await settle();
    expect(save).not.toHaveBeenCalled();
  });
});

describe("aktivitas", () => {
  test("presence:active saat tersambung, mengikuti terlihat atau tidak", async () => {
    const server = await fakeServer();
    let visible = false;
    const me = setup(server, () => visible);
    await me.connect();
    visible = true;
    me.client.activity.reportVisibility();
    await until(() => expect(server.state.active).toEqual([false, true]));
  });

  test("handleVisibility: menyambung lagi seketika hanya kalau terlihat dan terputus", async () => {
    const server = await fakeServer();
    let visible = true;
    const me = setup(server, () => visible);
    await me.connect();
    // Jeda singkat, masih jauh di bawah giliran percobaan berikutnya (1 detik).
    const pause = () => new Promise((resolve) => setTimeout(resolve, 200));
    const kick = async () => {
      server.kick();
      await until(() => expect(me.online.at(-1)).toBe(false));
    };

    me.client.handleVisibility();
    await pause();
    expect(server.state.connections).toBe(1);
    expect(me.online).toEqual([true]);

    await kick();
    visible = false;
    me.client.handleVisibility();
    await pause();
    expect(server.state.connections).toBe(1);

    visible = true;
    me.client.handleVisibility();
    await vi.waitFor(() => expect(server.state.connections).toBe(2), { timeout: 500 });
    await until(() => expect(me.online.at(-1)).toBe(true));

    me.client.stop();
    me.client.handleVisibility();
    await pause();
    expect(server.state.connections).toBe(2);
  });

  test("pesan datang menghapus yang mengetik; terputus dan stop mengosongkan", async () => {
    const server = await fakeServer();
    const chat = server.open();
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 0);
    const typists = () => me.client.activity.typistsIn(chat.id);

    server.typing(chat.id, OTHER);
    await until(() => expect(typists()).toEqual([OTHER]));
    server.emit(server.add(chat.id));
    await until(() => expect(typists()).toEqual([]));

    server.typing(chat.id, OTHER);
    await until(() => expect(typists()).toEqual([OTHER]));
    server.drop();
    await until(() => expect(typists()).toEqual([]));

    await until(() => expect(me.online.at(-1)).toBe(true));
    server.typing(chat.id, OTHER);
    await until(() => expect(typists()).toEqual([OTHER]));
    me.client.stop();
    expect(typists()).toEqual([]);
  });

  test("setelah send, mengetik dikabarkan lagi sesudah 1 detik", async () => {
    const server = await fakeServer();
    const chat = server.open();
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    cleanups.push(() => clock.mockRestore());

    me.client.activity.reportTyping(chat.id);
    await me.client.send(chat.id, "halo");
    clock.mockReturnValue(start + 1000);
    me.client.activity.reportTyping(chat.id);
    await until(() => expect(server.state.typing).toEqual([chat.id, chat.id]));
  });
});

describe("balas, edit, dan hapus", () => {
  const file = (): Attachment => ({
    id: createId(),
    size: 1,
    kind: "file",
    name: "a.pdf",
    secret,
  });
  const id = () => createId();

  /** Satu chat dengan satu pesan teks sendiri yang sudah tersimpan di perangkat. */
  async function ready(input: Partial<NewMessage> = { payload: packText("awal") }) {
    const server = await fakeServer();
    const chat = server.open();
    const first = server.add(chat.id, input, ME);
    const me = setup(server);
    await me.store.saveConversations([{ ...chat, lastSeq: 1 }]);
    const opened = await me.cipher.open([first]);
    await me.store.saveNewer(chat.id, { messages: opened, hasMore: false });
    const target = () => me.store.view(chat.id)[0] as LocalMessage;
    return { server, chat, first, me, target };
  }

  test("send dan sendFile membawa targetId", async () => {
    const { server, chat, first, me } = await ready();
    await me.connect();
    await me.client.send(chat.id, "balasan", first.id);
    await until(() => expect(server.state.received).toHaveLength(1));
    await me.client.sendFile(chat.id, file(), first.id);
    await until(() => expect(server.state.received).toHaveLength(2));
    await me.client.send(chat.id, "biasa");
    await until(() => expect(server.state.received).toHaveLength(3));
    expect(server.state.received.map((m) => m.targetId)).toEqual([first.id, first.id, undefined]);
    await until(() => expect(me.statuses(chat.id)).toEqual(Array(4).fill("sent")));
    expect(me.store.view(chat.id).map((m) => m.targetId)).toEqual([null, first.id, first.id, null]);
  });

  test("edit: langsung terlihat, terkirim setelah tersambung", async () => {
    const { server, chat, first, me, target } = await ready();
    await me.client.edit(target(), "diubah");
    expect(me.texts(chat.id)).toEqual(["diubah"]);
    expect(target()).toMatchObject({ isEdited: true, isChanging: true });

    await me.connect();
    await until(() => expect(target().isChanging).toBe(false));
    expect(server.state.received).toMatchObject([{ kind: "edit", targetId: first.id }]);
    expect(me.texts(chat.id)).toEqual(["diubah"]);
    expect(await me.store.countUnsent()).toBe(0);
  });

  test("remove: langsung kosong, filenya dibuang setelah server menerima", async () => {
    const one = file();
    const { server, chat, me, target } = await ready({
      id: one.id,
      kind: "file",
      fileId: one.id,
      payload: packFile(one),
    });
    await me.client.remove(target());
    expect(target()).toMatchObject({ payload: "", isChanging: true });
    expect(me.files.removed).toEqual([]);

    await me.connect();
    await until(() => expect(me.files.removed).toEqual([one.id]));
    await me.synced(chat.id, 2);
    expect(target().payload).toBe("");
    expect(target().isChanging).toBeFalsy();
    expect(server.state.received).toMatchObject([{ kind: "delete", enc: 1, payload: wrap("") }]);
  });

  test.each([
    ["edit", "invalid_request"],
    ["remove", "invalid_request"],
    ["edit", "forbidden"],
    ["remove", "forbidden"],
  ] as const)("%s ditolak server (%s): dibatalkan", async (action, error) => {
    const { server, chat, me, target } = await ready();
    server.state.behave = () => ({ reject: error });
    if (action === "edit") await me.client.edit(target(), "diubah");
    else await me.client.remove(target());
    await me.connect();
    await until(async () => expect(await me.store.countUnsent()).toBe(0));
    expect(me.texts(chat.id)).toEqual(["awal"]);
    expect(server.state.received).toHaveLength(1);
  });

  test.each(["langsung", "sinkron"])("delete yang datang %s mengosongkan pesan", async (way) => {
    const one = file();
    const { server, chat, first, me, target } = await ready({
      id: one.id,
      kind: "file",
      fileId: one.id,
      payload: packFile(one),
    });
    if (way === "langsung") await me.connect();
    const deletion = server.add(chat.id, { id: id(), kind: "delete", targetId: first.id }, ME);
    if (way === "langsung") server.emit(deletion);
    else await me.connect();

    await until(() => expect(me.files.removed).toEqual([one.id]));
    await me.synced(chat.id, 2);
    expect(target().payload).toBe("");
    expect(me.store.view(chat.id)).toHaveLength(1);
  });

  /** Pesan 1 dan 2, lalu `changes` edit, lalu tiga pesan baru yang sudah ada di perangkat. */
  async function older(changes: number, hasVisible: boolean) {
    const server = await fakeServer(3);
    const chat = server.open(hasVisible ? 2 : 0);
    const ids = server.messages(chat.id).map((m) => m.id);
    for (let i = 0; i < changes; i++) {
      server.add(chat.id, { kind: "edit", targetId: ids[0] ?? id() });
    }
    for (let i = 0; i < 3; i++) server.add(chat.id);
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, chat.lastSeq + changes + 3);
    server.state.queries.length = 0;
    return { server, chat, me };
  }
  const info = async (server: FakeServer, chatId: string) =>
    server.messages(chatId).map((m) => m.seq);

  test("loadOlder lanjut kalau satu halaman isinya hanya edit", async () => {
    const { server, chat, me } = await older(4, true);
    await me.client.loadOlder(chat.id);
    expect(server.state.queries).toHaveLength(2);
    expect(me.seqs(chat.id)).toEqual([1, 2, 7, 8, 9]);
    expect(await info(server, chat.id)).toHaveLength(9);
  });

  test("loadOlder berhenti kalau sudah habis", async () => {
    const { server, chat, me } = await older(6, false);
    await me.client.loadOlder(chat.id);
    expect(server.state.queries).toHaveLength(2);
    expect((await me.store.getConversation(chat.id))?.hasOlder).toBe(false);
    await me.client.loadOlder(chat.id);
    expect(server.state.queries).toHaveLength(2);
  });

  /** Perangkat baru: `visible` pesan, lalu `changes` edit sebagai yang terbaru. */
  async function fresh(visible: number, changes: number) {
    const server = await fakeServer(3);
    const chat = server.open(visible);
    const targetId = server.messages(chat.id)[0]?.id ?? id();
    for (let i = 0; i < changes; i++) server.add(chat.id, { kind: "edit", targetId });
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, visible + changes);
    return { server, chat, me };
  }

  test.each([
    [3, 2],
    [7, 3],
  ])("perangkat baru, %i edit terbaru: diambil sampai ada pesan", async (changes, pages) => {
    const { server, chat, me } = await fresh(2, changes);
    await until(() => expect(me.seqs(chat.id)).toEqual([1, 2]));
    expect(server.state.queries).toHaveLength(pages);
    expect(server.state.queries[0]).toEqual({});
  });

  test.each([
    [2, 1],
    [7, 3],
  ])("perangkat baru, hanya %i edit: berhenti kalau habis", async (changes, pages) => {
    const { server, chat, me } = await fresh(0, changes);
    await until(async () =>
      expect((await me.store.getConversation(chat.id))?.hasOlder).toBe(false),
    );
    expect(server.state.queries).toHaveLength(pages);
    expect(me.seqs(chat.id)).toEqual([]);
  });
});

describe("kunci enkripsi", () => {
  const withKeys = (server: FakeServer, sync: Keyring["sync"]) =>
    setup(server, undefined, undefined, undefined, sync);

  test("disamakan setiap tersambung", async () => {
    const server = await fakeServer();
    const sync = vi.fn(async () => {});
    const me = withKeys(server, sync);
    expect(sync).not.toHaveBeenCalled();
    await me.connect();
    await until(() => expect(sync).toHaveBeenCalledTimes(1));
    server.drop();
    await until(() => expect(sync).toHaveBeenCalledTimes(2));
  });

  test("gagal: dicoba lagi sampai berhasil", async () => {
    const server = await fakeServer();
    const sync = vi.fn(async () => {}).mockRejectedValueOnce(new Error("putus"));
    const me = withKeys(server, sync);
    await me.connect();
    await until(() => expect(sync).toHaveBeenCalledTimes(2));
  });

  test("setelah stop tidak dicoba lagi", async () => {
    const server = await fakeServer();
    const sync = vi.fn(async () => {
      throw new Error("putus");
    });
    const me = withKeys(server, sync);
    await me.connect();
    await until(() => expect(sync).toHaveBeenCalledTimes(1));
    me.client.stop();
    await passRetryDelay();
    expect(sync).toHaveBeenCalledTimes(1);
  });

  test("kunci yang gagal tidak menahan pesan", async () => {
    const server = await fakeServer();
    const chat = server.open();
    server.add(chat.id);
    const me = withKeys(server, async () => {
      throw new Error("putus");
    });
    await me.store.saveConversations([chat]);
    await me.client.send(chat.id, "halo");
    await me.connect();
    await me.synced(chat.id, 2);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
  });
});

describe("penguncian", () => {
  /** Satu chat kosong, dan klien yang belum tersambung. */
  async function ready(members?: Conversation["members"]) {
    const server = await fakeServer();
    const chat = server.open(0, members);
    const me = setup(server);
    await me.store.saveConversations([chat]);
    return { server, chat, me };
  }
  const member = (id: string, role: "member" | "left") => ({
    id,
    phone: "+6281200000001",
    name: null,
    about: null,
    avatarKey: null,
    role,
    deliveredSeq: 0,
    readSeq: 0,
  });

  test("yang dikirim terkunci, dan hanya untuk anggota yang belum keluar", async () => {
    const gone = crypto.randomUUID();
    const { server, chat, me } = await ready([
      member(ME, "member"),
      member(OTHER, "member"),
      member(gone, "left"),
    ]);
    await me.connect();
    await me.client.send(chat.id, "halo");
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(server.state.received).toMatchObject([{ enc: 1, roster: "v1" }]);
    expect(me.sealing.members).toEqual([[ME, OTHER]]);
    expect(me.store.view(chat.id)[0]).toMatchObject({ enc: 0, payload: packText("halo") });
  });

  test("conflict: daftar perangkat diambil lagi, dikunci ulang, lalu terkirim", async () => {
    const { server, chat, me } = await ready();
    await me.connect();
    await me.client.send(chat.id, "satu");
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    server.state.roster = "v2";
    await me.client.send(chat.id, "dua");
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
    expect(server.state.received.map((m) => m.roster)).toEqual(["v1", "v1", "v2"]);
    expect(me.sealing.forgotten).toEqual([chat.id]);
    expect(me.sealing.sealed).toBe(3);
  });

  test("conflict terus: menyerah setelah 3 kali, lalu dicoba lagi nanti", async () => {
    const { server, chat, me } = await ready();
    let conflicts = 3;
    server.state.behave = () => ({ reject: conflicts-- > 0 ? "conflict" : undefined });
    await me.client.send(chat.id, "halo");
    await me.connect();
    await until(() => expect(server.state.received).toHaveLength(3));
    // Percobaan berikutnya menunggu jeda, bukan langsung.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(server.state.received).toHaveLength(3);
    expect(me.statuses(chat.id)).toEqual(["pending"]);

    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(server.state.received).toHaveLength(4);
  });

  test("kunci belum siap: tidak sinkron dan tidak mengirim, lalu mulai begitu siap", async () => {
    const server = await fakeServer();
    const chat = server.open(1);
    let state: ReturnType<Keyring["state"]> = "locked";
    const listeners = new Set<() => void>();
    const me = setup(server, undefined, undefined, undefined, undefined, {
      state: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    await me.store.saveConversations([chat]);
    await me.client.send(chat.id, "halo");
    await me.connect();
    server.emit(server.add(chat.id));
    server.update({ ...chat, title: "Baru" }, []);
    server.envelopes();
    await until(() => expect(server.state.answers).toHaveLength(1));
    await passRetryDelay();
    expect(server.state.queries).toEqual([]);
    expect(server.state.received).toEqual([]);
    expect(me.sealing.received).toBe(0);
    expect((await me.store.getConversation(chat.id))?.title).toBeNull();

    state = "ready";
    for (const listener of listeners) listener();
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent", "sent"]));
    expect(server.state.received).toHaveLength(1);

    me.client.stop();
    expect(listeners.size).toBe(0);
  });

  test("envelopes:new membuka pesan yang tadinya terkunci", async () => {
    const server = await fakeServer();
    const chat = server.open(2);
    const me = setup(server);
    me.sealing.isMissing = () => true;
    await me.connect();
    await me.synced(chat.id, 2);
    expect(me.store.view(chat.id).map((m) => m.enc)).toEqual([1, 1]);

    me.sealing.isMissing = () => false;
    server.envelopes();
    await until(() => expect(me.texts(chat.id)).toEqual(names(1, 2)));
    expect(await me.store.listLocked()).toEqual([]);
  });

  test("delete yang terkunci tidak menghapus apa pun sampai terbuka", async () => {
    const server = await fakeServer();
    const chat = server.open();
    const one: Attachment = { id: createId(), size: 1, kind: "file", name: "a.pdf", secret };
    const first = server.add(chat.id, { id: one.id, kind: "file", payload: packFile(one) });
    const me = setup(server);
    me.sealing.isMissing = ({ kind }) => kind === "delete";
    await me.connect();
    await me.synced(chat.id, 1);

    server.emit(server.add(chat.id, { kind: "delete", targetId: first.id }));
    await me.synced(chat.id, 2);
    expect(me.files.removed).toEqual([]);
    expect(me.store.view(chat.id)[0]?.payload).toBe(packFile(one));

    me.sealing.isMissing = () => false;
    server.envelopes();
    await until(() => expect(me.files.removed).toEqual([one.id]));
    await until(() => expect(me.store.view(chat.id)[0]?.payload).toBe(""));
  });

  test("not_found saat mengunci: ditandai gagal, yang berikutnya terkirim", async () => {
    const { server, chat, me } = await ready();
    me.sealing.failures.push(new ApiFailure("not_found", "tidak ada"));
    await me.client.send(chat.id, "satu");
    await me.client.send(chat.id, "dua");
    await me.connect();
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "failed"]));
    expect(server.state.received).toHaveLength(1);
  });

  test.each([
    ["offline", new ApiFailure("offline", "putus")],
    ["kesalahan lain", new Error("anggota belum sama")],
  ])("%s saat mengunci: dicoba lagi", async (_name, error) => {
    const { server, chat, me } = await ready();
    me.sealing.failures.push(error);
    await me.client.send(chat.id, "halo");
    await me.connect();
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(server.state.received).toHaveLength(1);
  });
});

describe("anggota dari server", () => {
  const EVE = uid("eve");
  const plain = [memberOf(ME), memberOf(OTHER)];
  const withEve = [...plain, memberOf(EVE)];
  const added = (server: FakeServer, chatId: string, userId: string) =>
    Object.assign(server.add(chatId), {
      kind: "system",
      enc: 0,
      payload: JSON.stringify({ type: "added", userIds: [userId] }),
    });

  test("chat berdua berisi tiga orang: diabaikan dari daftar dan conversation:updated", async () => {
    const server = await fakeServer();
    const listed = server.open(0, withEve);
    const good = server.open();
    const me = setup(server);
    await me.connect();
    await me.synced(good.id, 0);
    expect(await me.store.getConversation(listed.id)).toBeUndefined();

    const pushed = { ...listed, id: crypto.randomUUID() };
    server.update(pushed, []);
    // Kabar sesudahnya sebagai penanda bahwa yang sebelumnya sudah diproses.
    server.update({ ...good, title: "penanda" }, []);
    await until(async () =>
      expect((await me.store.getConversation(good.id))?.title).toBe("penanda"),
    );
    expect(await me.store.getConversation(pushed.id)).toBeUndefined();
  });

  test("addConversation menolak chat berdua yang tidak wajar", async () => {
    const server = await fakeServer();
    const me = setup(server);
    const chat = server.open(0, withEve);
    await expect(me.client.addConversation(chat)).rejects.toThrow("tidak wajar");
    expect(await me.store.getConversation(chat.id)).toBeUndefined();
  });

  test("pesan dari bukan anggota tetap terkunci sampai ia ditambahkan", async () => {
    const server = await fakeServer();
    const chat = { ...server.open(), type: "group" as const };
    server.api.listConversations = async () => [];
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();

    server.emit(server.add(chat.id, {}, EVE));
    await me.synced(chat.id, 1);
    expect(me.store.view(chat.id).map((m) => m.enc)).toEqual([1]);

    // Muncul di daftar anggota saja belum cukup.
    server.update({ ...chat, members: withEve, lastSeq: 1 }, []);
    await until(async () =>
      expect((await me.store.getConversation(chat.id))?.members).toHaveLength(3),
    );
    expect(me.store.view(chat.id).map((m) => m.enc)).toEqual([1]);
    await me.client.acceptMembers(chat.id, [EVE]);
    await until(() => expect(me.texts(chat.id)).toEqual(["pesan 1"]));
  });

  test.each([
    ["diri sendiri ditambahkan lagi", ME, [EVE]],
    ["orang lain yang ditambahkan", OTHER, [EVE]],
  ])("%s: yang belum diberitahukan sesuai", async (_name, target, expected) => {
    const server = await fakeServer();
    const chat = { ...server.open(), type: "group" as const };
    server.api.listConversations = async () => [];
    const me = setup(server);
    await me.store.saveConversations([chat]);
    await me.connect();

    server.update({ ...chat, members: withEve, lastSeq: 1 }, [added(server, chat.id, target)]);
    await me.synced(chat.id, 1);
    await until(async () => {
      const known = await me.store.getConversation(chat.id);
      expect(known && unannouncedIn(known)).toEqual(expected);
    });
  });
});

describe("nomor dan antrean dari server", () => {
  const EVE = uid("eve");
  const system = (server: FakeServer, chatId: string, event: object, senderId: string = OTHER) =>
    Object.assign(server.add(chatId, {}, senderId), {
      kind: "system",
      enc: 0,
      payload: JSON.stringify(event),
    });

  test("catatan grup dari yang bukan anggota tetap terbaca", async () => {
    const server = await fakeServer();
    const chat = server.open();
    system(server, chat.id, { type: "left" }, EVE);
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 1);
    expect(me.store.view(chat.id).map((m) => m.enc)).toEqual([0]);
  });

  test("Budi keluar, masuk lagi, menulis, lalu keluar selagi offline: terbuka", async () => {
    const server = await fakeServer();
    const chat = { ...server.open(), type: "group" as const };
    const left = [memberOf(ME), { ...memberOf(OTHER), role: "left" as const }];
    let listed: Conversation = chat;
    server.api.listConversations = async () => [{ ...listed }];
    const me = setup(server);
    await me.store.saveConversations([chat]);

    // Keluar yang pertama sudah diketahui perangkat ini.
    const first = system(server, chat.id, { type: "left" });
    await me.store.saveConversations([{ ...chat, members: left, lastSeq: 1 }], [first]);

    system(server, chat.id, { type: "added", userIds: [OTHER] }, ME);
    server.add(chat.id);
    server.add(chat.id);
    system(server, chat.id, { type: "left" });
    listed = { ...chat, members: left, lastSeq: 5 };
    await me.connect();

    await me.synced(chat.id, 5);
    await until(() => expect(me.store.view(chat.id).map((m) => m.enc)).toEqual([0, 0, 0, 0, 0]));
    expect(me.texts(chat.id).slice(2, 4)).toEqual(["pesan 3", "pesan 4"]);
  });

  /** Satu chat berisi dua pesan, salah satunya milik sendiri, sudah tersinkron. */
  async function synced() {
    const server = await fakeServer();
    const chat = server.open();
    server.add(chat.id, { payload: packText("awal") }, ME);
    server.add(chat.id);
    const me = setup(server);
    await me.connect();
    await me.synced(chat.id, 2);
    /** Server menjawab dengan nomor yang sudah dipakai pesan lain. */
    const answerPast = () => {
      server.state.behave = () => ({
        stored: (message) => {
          message.seq = 1;
          return true;
        },
      });
    };
    return { server, chat, me, answerPast };
  }

  test("dijawab nomor yang sudah lewat: pesannya failed", async () => {
    const { chat, me, answerPast } = await synced();
    answerPast();
    await me.client.send(chat.id, "baru");
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent", "failed"]));
  });

  test("edit dijawab nomor yang sudah lewat: dibatalkan", async () => {
    const { server, chat, me, answerPast } = await synced();
    answerPast();
    await me.client.edit(me.store.view(chat.id)[0] as LocalMessage, "diubah");
    await until(() => expect(server.state.received).toHaveLength(1));
    await until(async () => expect(await me.store.countUnsent()).toBe(0));
    expect(me.texts(chat.id)[0]).toBe("awal");
  });

  test("edit sesudah edit dari jam yang terlalu cepat tetap berlaku", async () => {
    const { server, chat, me } = await synced();
    const tomorrow = (Date.now() + 24 * 60 * 60 * 1000).toString(16).padStart(12, "0");
    const id = `${tomorrow.slice(0, 8)}-${tomorrow.slice(8)}-7000-8000-000000000000`;
    const targetId = server.messages(chat.id)[0]?.id as string;
    const payload = packText("dari HP lain");
    server.emit(server.add(chat.id, { id, kind: "edit", targetId, payload }, ME));
    await me.synced(chat.id, 3);

    await me.client.edit(me.store.view(chat.id)[0] as LocalMessage, "diubah");
    await until(() => expect(server.state.received).toHaveLength(1));
    expect(me.texts(chat.id)[0]).toBe("diubah");
    expect((server.state.received[0]?.id ?? "") > id).toBe(true);
    // Pesan berikutnya tidak ikut maju.
    await me.client.send(chat.id, "biasa");
    await until(() => expect(server.state.received).toHaveLength(2));
    expect((server.state.received[1]?.id ?? "") < id).toBe(true);
  });

  test("percakapan yang gagal tidak menahan yang lain, urutannya tetap", async () => {
    const server = await fakeServer();
    const [stuck, free] = [server.open(), server.open()];
    let fails = true;
    server.state.behave = (m) => ({
      reject: fails && m.conversationId === stuck.id ? "internal" : undefined,
    });
    const me = setup(server);
    await me.store.saveConversations([stuck, free]);
    await me.client.send(stuck.id, "satu");
    await me.client.send(stuck.id, "dua");
    await me.client.send(free.id, "lain");
    await me.connect();

    await until(() => expect(me.statuses(free.id)).toEqual(["sent"]));
    expect(me.statuses(stuck.id)).toEqual(["pending", "pending"]);
    const textsFor = (id: string) =>
      server.state.received
        .filter((m) => m.conversationId === id)
        .map((m) => unpackText(unwrap(m.payload)));
    expect(textsFor(stuck.id)).not.toContain("dua");

    fails = false;
    await until(() => expect(me.statuses(stuck.id)).toEqual(["sent", "sent"]));
    expect(me.texts(stuck.id)).toEqual(["satu", "dua"]);
  }, 20_000);

  test("addConversation menolak ID chat berdua yang sudah dipakai orang lain", async () => {
    const { chat, me } = await synced();
    const other = { ...chat, members: [memberOf(ME), memberOf(EVE)] };
    await expect(me.client.addConversation(other)).rejects.toThrow("tidak wajar");
    const known = await me.store.getConversation(chat.id);
    expect(known?.members.map((each) => each.id)).toEqual([ME, OTHER]);
  });
});

describe("anggota tanpa catatan", () => {
  const [EVE, FAY] = [uid("eve"), uid("fay")];
  const plain = [memberOf(ME), memberOf(OTHER)];
  const system = (server: FakeServer, chatId: string, event: object, senderId: string = OTHER) =>
    Object.assign(server.add(chatId, {}, senderId), {
      kind: "system",
      enc: 0,
      payload: JSON.stringify(event),
    });
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 300));

  /** Grup yang sudah tersimpan di perangkat. Daftar percakapan diatur tiap tes. */
  async function grouped() {
    const server = await fakeServer();
    const chat = { ...server.open(), type: "group" as const };
    server.api.listConversations = async () => [];
    const me = setup(server);
    await me.store.saveConversations([chat]);
    const join = (...ids: string[]) =>
      me.store.saveConversations([
        { ...chat, members: [...plain, ...ids.map((id) => memberOf(id))] },
      ]);
    const roles = async () =>
      (await me.store.getConversation(chat.id))?.members.map((each) => [each.id, each.role]);
    return { server, chat, me, join, roles };
  }

  test("muncul lalu hilang tanpa catatan: pesannya tetap terkunci", async () => {
    const { server, chat, me } = await grouped();
    await me.connect();
    server.update({ ...chat, members: [...plain, memberOf(EVE)] }, []);
    server.update({ ...chat, members: plain, lastSeq: 1_000_000 }, []);
    await until(async () =>
      expect((await me.store.getConversation(chat.id))?.lastSeq).toBe(1_000_000),
    );
    server.emit(server.add(chat.id, {}, EVE));
    await me.synced(chat.id, 1);
    server.envelopes();
    await pause();
    expect(me.store.view(chat.id).map((m) => m.enc)).toEqual([1]);
  });

  test("pesan ke grup ditahan sampai disetujui, chat lain jalan", async () => {
    const { server, chat, me, join } = await grouped();
    const free = server.open();
    await me.store.saveConversations([free]);
    await join(EVE);
    await me.connect();
    server.emit(server.add(chat.id, {}, EVE));
    await me.synced(chat.id, 1);
    await me.client.send(chat.id, "rahasia");
    await me.client.send(free.id, "lain");

    await until(() => expect(me.statuses(free.id)).toEqual(["sent"]));
    expect(me.statuses(chat.id)).toEqual(["sent", "pending"]);
    expect(me.store.view(chat.id)[0]?.enc).toBe(1);
    expect(server.state.received.map((m) => m.conversationId)).toEqual([free.id]);

    await me.client.acceptMembers(chat.id, [EVE]);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
    await until(() => expect(me.texts(chat.id)).toEqual(["pesan 1", "rahasia"]));
  });

  test("dua tanpa catatan, disetujui satu: tetap ditahan", async () => {
    const { server, chat, me, join } = await grouped();
    await join(EVE, FAY);
    await me.connect();
    await me.client.send(chat.id, "rahasia");
    await me.client.acceptMembers(chat.id, [EVE]);
    await pause();
    const known = await me.store.getConversation(chat.id);
    expect(known && unannouncedIn(known)).toEqual([FAY]);
    expect(me.statuses(chat.id)).toEqual(["pending"]);
    expect(server.state.received).toEqual([]);
  });

  test("catatan tersinkron belakangan: terkirim tanpa persetujuan", async () => {
    const { server, chat, me, join } = await grouped();
    await join(EVE);
    await me.connect();
    await me.client.send(chat.id, "halo");
    await pause();
    expect(me.statuses(chat.id)).toEqual(["pending"]);

    system(server, chat.id, { type: "added", userIds: [EVE] });
    server.update({ ...chat, members: [...plain, memberOf(EVE)], lastSeq: 1 }, []);
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent", "sent"]));
  });

  test("pesan menyusul gap sebelum daftar anggota: akhirnya terbuka", async () => {
    const { server, chat, me } = await grouped();
    system(server, chat.id, { type: "added", userIds: [EVE] });
    const fromEve = server.add(chat.id, {}, EVE);
    system(server, chat.id, { type: "left" }, EVE);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gone = { ...memberOf(EVE), role: "left" as const };
    server.api.listConversations = async () => {
      await held;
      return [{ ...chat, members: [...plain, gone], lastSeq: 3 }];
    };
    const late = setup(server, () => true, me.store);
    await late.connect();
    server.emit(fromEve);
    await late.synced(chat.id, 3);
    release();
    await until(() => expect(late.store.view(chat.id).map((m) => m.enc)).toEqual([0, 0, 0]));
    expect(late.texts(chat.id)[1]).toBe("pesan 2");
  });

  test.each(["conversation:updated", "addConversation"])(
    "%s yang basi tidak menghapus anggota baru, dan tidak macet",
    async (way) => {
      const { server, chat, me, roles } = await grouped();
      server.add(chat.id);
      server.add(chat.id);
      const newer = { ...chat, members: [...plain, memberOf(EVE)], lastSeq: 2 };
      let lists = 0;
      server.api.listConversations = async () => {
        lists++;
        return [newer];
      };
      const late = setup(server, () => true, me.store);
      await late.connect();
      await late.synced(chat.id, 2);
      await until(() => expect(lists).toBe(1));

      const stale = { ...chat, members: plain, lastSeq: 1 };
      if (way === "addConversation") await late.client.addConversation(stale);
      else server.update(stale, []);
      await until(() => expect(lists).toBe(2));
      expect(await roles()).toEqual([
        [ME, "member"],
        [OTHER, "member"],
        [EVE, "member"],
      ]);
      // Antrean percakapannya tetap jalan.
      server.emit(server.add(chat.id));
      await late.synced(chat.id, 3);
    },
  );

  test.each([
    ["ApiFailure", new ApiFailure("internal", "rusak")],
    ["galat biasa", new Error("anggota belum sama")],
  ])("gagal mengunci (%s) di satu grup tidak menahan chat lain", async (_name, error) => {
    const { server, chat, me } = await grouped();
    const free = server.open();
    await me.store.saveConversations([free]);
    const seal = me.cipher.seal;
    me.cipher.seal = async (message, memberIds) => {
      if (message.conversationId === chat.id) throw error;
      return seal(message, memberIds);
    };
    await me.client.send(chat.id, "tertahan");
    await me.client.send(free.id, "lain");
    await me.connect();
    await until(() => expect(me.statuses(free.id)).toEqual(["sent"]));
    expect(me.statuses(chat.id)).toEqual(["pending"]);
  });
});

describe("grup: siapa yang diakui", () => {
  const EVE = uid("eve");
  const plain = [memberOf(ME), memberOf(OTHER)];
  const withEve = [...plain, memberOf(EVE)];
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 300));

  async function prepared() {
    const server = await fakeServer();
    const chat = { ...server.open(), type: "group" as const, members: plain };
    server.api.listConversations = async () => [];
    const me = setup(server);
    const sealedFor: string[][] = [];
    const seal = me.cipher.seal;
    me.cipher.seal = async (message, memberIds) => {
      sealedFor.push([...memberIds].toSorted());
      return seal(message, memberIds);
    };
    const unannounced = async () => {
      const known = await me.store.getConversation(chat.id);
      return known && unannouncedIn(known);
    };
    return { server, chat, me, sealedFor, unannounced };
  }

  const toUser = (id: string) => {
    const { role: _, deliveredSeq: __, readSeq: ___, ...user } = memberOf(id);
    return user;
  };
  type Prepared = Awaited<ReturnType<typeof prepared>>;
  /** Membuat grup berdua dengan OTHER, lalu server menjawab dengan `answer`. */
  const create = ({ chat, me }: Prepared, answer: Conversation) =>
    createGroup({
      api: { createGroup: async () => answer },
      client: me.client,
      store: me.store,
      id: chat.id,
      title: "Arisan",
      user: toUser(ME),
      others: [toUser(OTHER)],
    });

  async function expectHeld({ server, chat, me, unannounced }: Prepared, client = me.client) {
    await client.send(chat.id, "rahasia");
    await pause();
    expect((await me.store.getConversation(chat.id))?.type).toBe("group");
    expect(await unannounced()).toEqual([EVE]);
    expect(me.statuses(chat.id)).toEqual(["pending"]);
    expect(server.state.received).toEqual([]);
  }

  test("disisipi lewat jawaban server: pesan tertahan", async () => {
    const all = await prepared();
    await all.me.connect();
    await create(all, { ...all.chat, members: withEve });
    await expectHeld(all);
  });

  test("disisipi lewat conversation:updated sebelum server menjawab: pesan tertahan", async () => {
    const all = await prepared();
    await all.me.connect();
    await createGroup({
      api: {
        createGroup: async () => {
          all.server.update({ ...all.chat, members: withEve }, []);
          await until(async () => expect(await all.unannounced()).toEqual([EVE]));
          return { ...all.chat, members: withEve };
        },
      },
      client: all.me.client,
      store: all.me.store,
      id: all.chat.id,
      title: "Arisan",
      user: toUser(ME),
      others: [toUser(OTHER)],
    });
    await expectHeld(all);
  });

  test("disisipi lewat sinkron setelah dimuat ulang: pesan tertahan", async () => {
    const all = await prepared();
    const lost = new Error("aplikasinya ditutup");
    const failing = createGroup({
      api: { createGroup: () => Promise.reject(lost) },
      client: all.me.client,
      store: all.me.store,
      id: all.chat.id,
      title: "Arisan",
      user: toUser(ME),
      others: [toUser(OTHER)],
    });
    await expect(failing).rejects.toBe(lost);
    all.server.api.listConversations = async () => [{ ...all.chat, members: withEve }];
    const reloaded = setup(all.server, () => true, all.me.store);
    await reloaded.connect();
    await until(async () => expect(await all.unannounced()).toEqual([EVE]));
    await expectHeld(all, reloaded.client);
  });

  const asDirect = (chat: Conversation) => ({
    ...chat,
    type: "direct" as const,
    title: null,
    members: [memberOf(ME), memberOf(EVE)],
  });

  test("server menjawab chat berdua: ditolak", async () => {
    const all = await prepared();
    await all.me.connect();
    await expect(create(all, asDirect(all.chat))).rejects.toThrow("tidak wajar");
    expect((await all.me.store.getConversation(all.chat.id))?.type).toBe("group");
  });

  test.each(["conversation:updated", "sinkron"])(
    "jenisnya diganti lewat %s: tetap grup dan orang asingnya ketahuan",
    async (way) => {
      const all = await prepared();
      await all.me.connect();
      await create(all, all.chat);
      let client = all.me.client;
      if (way === "sinkron") {
        all.server.api.listConversations = async () => [asDirect(all.chat)];
        const reloaded = setup(all.server, () => true, all.me.store);
        await reloaded.connect();
        client = reloaded.client;
      } else {
        all.server.update(asDirect(all.chat), []);
      }
      await until(async () => expect(await all.unannounced()).toEqual([EVE]));
      await expectHeld(all, client);
    },
  );

  test("yang hilang dari daftar tanpa catatan tidak diberi kunci", async () => {
    const { chat, me, sealedFor } = await prepared();
    await me.store.saveConversations([{ ...chat, members: withEve }]);
    await me.store.saveConversations([chat]);
    await me.connect();
    await me.client.send(chat.id, "halo");
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(sealedFor).toEqual([[ME, OTHER].toSorted()]);
  });

  test("orang asing yang sudah pergi tidak menahan pesan", async () => {
    const { chat, me, sealedFor, unannounced } = await prepared();
    await me.store.saveConversations([chat]);
    await me.store.saveConversations([{ ...chat, members: withEve }]);
    await me.store.saveConversations([chat]);
    await me.connect();
    await me.client.send(chat.id, "halo");
    await until(() => expect(me.statuses(chat.id)).toEqual(["sent"]));
    expect(await unannounced()).toEqual([EVE]);
    expect(sealedFor).toEqual([[ME, OTHER].toSorted()]);
  });

  test("pengguna sudah keluar: antrean grup gagal, chat lain jalan", async () => {
    const { server, chat, me } = await prepared();
    const free = server.open();
    const left = [{ ...memberOf(ME), role: "left" as const }, memberOf(OTHER)];
    await me.store.saveConversations([{ ...chat, members: left }, free]);
    await me.client.send(chat.id, "telat");
    await me.client.send(free.id, "lain");
    await me.connect();
    await until(() => expect(me.statuses(free.id)).toEqual(["sent"]));
    expect(me.statuses(chat.id)).toEqual(["failed"]);
    expect(server.state.received.map((each) => each.conversationId)).toEqual([free.id]);
  });

  test("daftar basi saat sinkron membuat sinkron diulang", async () => {
    const { server, chat, me } = await prepared();
    server.add(chat.id);
    server.add(chat.id);
    await me.store.saveConversations([chat]);
    await me.store.saveNewer(chat.id, await server.api.listMessages(chat.id, {}));
    let lists = 0;
    server.api.listConversations = async () => [{ ...chat, lastSeq: ++lists === 1 ? 1 : 2 }];
    await setup(server, () => true, me.store).connect();
    await vi.waitFor(() => expect(lists).toBe(2), { timeout: 8000 });
  }, 10_000);
});

describe("akun yang dihapus", () => {
  test("antrean ke chatnya gagal tanpa dikirim, chat lain jalan", async () => {
    const server = await fakeServer();
    const chat = server.open();
    const free = server.open();
    server.api.listConversations = async () => [];
    const me = setup(server);
    const gone = { ...memberOf(OTHER), phone: null };
    await me.store.saveConversations([{ ...chat, members: [memberOf(ME), gone] }, free]);
    await me.client.send(chat.id, "telat");
    await me.client.send(free.id, "lain");
    await me.connect();
    await until(() => expect(me.statuses(free.id)).toEqual(["sent"]));
    expect(me.statuses(chat.id)).toEqual(["failed"]);
    expect(server.state.received.map((each) => each.conversationId)).toEqual([free.id]);
  });

  test("user:updated tanpa nomor: tersimpan, profil sendiri tidak dikabarkan", async () => {
    const server = await fakeServer();
    const chat = server.open();
    server.api.listConversations = async () => [];
    const me = setup(server);
    await me.store.saveConversations([{ ...chat, members: [memberOf(ME), memberOf(OTHER)] }]);
    await me.connect();
    const phones = async () =>
      (await me.store.getConversation(chat.id))?.members.map((each) => each.phone);
    const { role: _, deliveredSeq: __, readSeq: ___, ...other } = memberOf(OTHER);

    server.updateUser({ ...other, phone: null });
    await until(async () => expect((await phones())?.[1]).toBeNull());
    server.updateUser({ ...other, id: ME, phone: null });
    await until(async () => expect(await phones()).toEqual([null, null]));
    expect(me.profiles).toEqual([]);
  });
});

describe("setelah server dipulihkan dari cadangan", () => {
  const texts = (from: number, to: number) => range(from, to).map((seq) => `teks ${seq}`);

  /** Server pesan dan server kunci, dengan kripto sungguhan. */
  async function restorable() {
    const server = await fakeServer();
    const chat = server.open();
    const keys = devices.fakeServer();
    const me = devices.makeDevice(keys, ME);
    const other = devices.makeDevice(keys, OTHER);
    await me.keyring.sync();
    await other.keyring.sync();
    keys.state.conversations.set(chat.id, new Set([ME, OTHER]));

    const say = async (from: number, to: number) => {
      for (const seq of range(from, to)) {
        const sealed = await devices.send(keys, other, chat.id, `teks ${seq}`);
        server.add(chat.id, { id: sealed.id, enc: 1, payload: sealed.payload });
      }
    };
    /** Seperti `repairAfterRestore`: 100 perintah hapus tanpa isi, menunjuk pesan terakhir. */
    const repair = () => {
      const targetId = server.messages(chat.id).at(-1)?.id as string;
      for (let i = 0; i < 100; i++) {
        server.add(chat.id, { kind: "delete", enc: 1, payload: "", targetId });
      }
      return targetId;
    };
    /** Aplikasi di satu perangkat. Membuka lagi dengan `store` yang sama meneruskan isinya. */
    const launch = async (store = memoryStore(ME)) => {
      const client = createChatClient({
        url: server.url,
        userId: ME,
        api: { ...server.api, accessToken: async () => "token" },
        store,
        files: fakeFiles().transport,
        keyring: me.keyring,
        cipher: me.cipher,
        isVisible: () => true,
      });
      cleanups.push(() => client.stop());
      client.start();
      const shows = async (expected: string[], syncedSeq: number) =>
        until(async () => {
          expect((await store.getConversation(chat.id))?.syncedSeq).toBe(syncedSeq);
          const listed = await store.listMessages(chat.id, 1000);
          expect(listed.map((each) => unpackText(each.payload))).toEqual(expected);
          expect(await store.listLocked()).toEqual([]);
          // Semuanya dari orang lain dan belum dibaca. Pengisinya tidak dihitung.
          const [shown] = await store.listChats();
          expect(shown?.unread).toBe(expected.length);
          expect(unpackText(shown?.last?.payload ?? "")).toBe(expected.at(-1));
        });
      return { client, store, shows };
    };
    return { server, chat, say, repair, launch };
  }

  test("sudah punya sampai 103: pesan 201 masuk, pengisinya diabaikan", async () => {
    const { server, chat, say, repair, launch } = await restorable();
    await say(1, 50);
    const before = await launch();
    await before.shows(texts(1, 50), 50);
    await say(51, 103);
    for (const message of server.messages(chat.id).slice(50)) server.emit(message);
    await before.shows(texts(1, 103), 103);
    before.client.stop();

    server.rewind(chat.id, 100);
    const target = repair();
    await say(201, 201);
    const after = await launch(before.store);
    await after.shows([...texts(1, 103), "teks 201"], 201);
    const [kept] = await after.store.findMessages([target]);
    expect(unpackText(kept?.payload ?? "")).toBe("teks 100");
  }, 30_000);

  test("tertinggal di 98: menyusul sampai pesan 201", async () => {
    const { say, repair, launch } = await restorable();
    await say(1, 98);
    const before = await launch();
    await before.shows(texts(49, 98), 98);
    before.client.stop();

    await say(99, 100);
    repair();
    await say(201, 201);
    const behind = await launch(before.store);
    await behind.shows([...texts(49, 100), "teks 201"], 201);
  }, 30_000);

  test("perangkat baru, halaman pertama pengisi semua: mengambil sampai ada pesan", async () => {
    const { server, say, repair, launch } = await restorable();
    await say(1, 100);
    repair();
    const fresh = await launch();
    await fresh.shows(texts(51, 100), 200);
    expect(server.state.queries).toEqual([{}, { before: 151 }, { before: 101 }]);
  }, 30_000);

  test("perangkat baru setelah ada pesan baru: pesan 201 tampil", async () => {
    const { say, repair, launch } = await restorable();
    await say(1, 100);
    repair();
    await say(201, 201);
    const fresh = await launch();
    await fresh.shows(["teks 201"], 201);
  }, 30_000);
});
