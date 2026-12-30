import type {
  ClientEvents,
  Conversation,
  ErrorCode,
  Message,
  MessagePage,
  MessagesQuery,
  NewMessage,
  ServerEvents,
} from "@chatara/shared";
import { io, type Socket } from "socket.io-client";
import { createId } from "./id.ts";
import type { ChatStore, LocalMessage } from "./store.ts";
import { packText } from "./text.ts";
import { createWorker } from "./worker.ts";

const SYNC_AT_ONCE = 5;
const REPLY_TIMEOUT_MS = 10_000;
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;

/** Kegagalan yang tidak akan berhasil walau dikirim ulang. */
const permanentErrors: ErrorCode[] = ["invalid_request", "not_found"];

/** Permintaan ke server yang dibutuhkan. Cara loginnya berbeda di web dan mobile. */
export interface ChatApi {
  /** Token yang masih berlaku. `renew` memaksa token baru. */
  accessToken(renew: boolean): Promise<string>;
  listConversations(): Promise<Conversation[]>;
  listMessages(conversationId: string, query: MessagesQuery): Promise<MessagePage>;
}

interface ChatClientOptions {
  /** Alamat server. Tanpa ini, dipakai alamat halaman web ini sendiri. */
  url?: string;
  userId: string;
  api: ChatApi;
  store: ChatStore;
  onOnlineChange?: (online: boolean) => void;
  /** Apakah aplikasinya sedang terlihat. Kalau tidak, server mengirim notifikasi. */
  isVisible: () => boolean;
}

/**
 * Mengirim dan menerima pesan. Tampilan tidak pernah membaca dari sini, tetapi dari `store`:
 * jaringan hanya memperbarui data di perangkat.
 */
export function createChatClient({
  url = "/",
  userId,
  api,
  store,
  onOnlineChange,
  isVisible,
}: ChatClientOptions) {
  let renewToken = false;
  const socket: Socket<ServerEvents, ClientEvents> = io(url, {
    autoConnect: false,
    forceNew: true,
    transports: ["websocket"],
    auth: (send) => {
      api.accessToken(renewToken).then(
        (token) => {
          renewToken = false;
          send({ token });
        },
        // Tanpa token server menolak, lalu dicoba lagi lewat connect_error.
        () => send({}),
      );
    },
  });

  // Perubahan pada satu percakapan dikerjakan berurutan, supaya sinkron dan pesan yang
  // baru masuk tidak saling mendahului.
  const queues = new Map<string, Promise<unknown>>();
  function inOrder<T>(conversationId: string, task: () => Promise<T>): Promise<T> {
    const result = (queues.get(conversationId) ?? Promise.resolve()).then(task);
    queues.set(
      conversationId,
      result.catch(() => {}),
    );
    return result;
  }

  /** Mengambil semua pesan setelah nomor terakhir yang dimiliki. */
  async function catchUp(conversationId: string) {
    let hasMore = true;
    while (hasMore) {
      const after = (await store.getConversation(conversationId))?.syncedSeq;
      const page = await api.listMessages(conversationId, after === undefined ? {} : { after });
      await store.saveNewer(conversationId, page);
      // Halaman pertama berisi pesan terbaru, dan sisanya adalah pesan lama.
      hasMore = after !== undefined && page.hasMore;
    }
  }

  const receive = (message: Message) =>
    inOrder(message.conversationId, async () => {
      if (await store.receive(message)) return;
      if (await store.getConversation(message.conversationId)) {
        await catchUp(message.conversationId);
      } else {
        // Chat baru dari orang lain: ambil dulu daftar percakapannya.
        sync.run();
      }
    });

  const syncConversation = ({ id, lastSeq }: Conversation) =>
    inOrder(id, async () => {
      const syncedSeq = (await store.getConversation(id))?.syncedSeq;
      if (syncedSeq === undefined || syncedSeq < lastSeq) await catchUp(id);
    });

  const sync = createWorker(async () => {
    const conversations = await api.listConversations();
    await store.saveConversations(conversations);
    // Satu antrean dikerjakan bersama, karena perangkat baru bisa punya ratusan percakapan.
    const waiting = conversations.values();
    const workers = Array.from({ length: SYNC_AT_ONCE }, async () => {
      for (const conversation of waiting) await syncConversation(conversation);
    });
    // Ditunggu semuanya, supaya percobaan ulang tidak berjalan bersama yang belum selesai.
    const failure = (await Promise.allSettled(workers)).find(({ status }) => status === "rejected");
    if (failure) throw new Error("Sebagian percakapan gagal disinkronkan", { cause: failure });
  });

  async function deliver(message: NewMessage) {
    try {
      return await socket.timeout(REPLY_TIMEOUT_MS).emitWithAck("message:send", message);
    } catch (error) {
      // Tidak dijawab berarti jaringannya mati tanpa ketahuan. Diputus supaya langsung
      // menyambung ulang, karena Socket.IO sendiri baru sadar setelah puluhan detik.
      socket.io.engine?.close();
      throw error;
    }
  }

  // Satu per satu, supaya urutannya sama dengan urutan menulisnya.
  const outbox = createWorker(async () => {
    for (const message of await store.listPending()) {
      if (!socket.connected) return;
      const { id, conversationId, enc, payload } = message;
      const reply = await deliver({ id, conversationId, kind: "text", enc: 0, payload });

      if (reply.ok) {
        const { senderId, kind } = message;
        const { seq, createdAt } = reply;
        await receive({ id, conversationId, seq, senderId, kind, enc, payload, createdAt });
      } else if (permanentErrors.includes(reply.error)) {
        await store.setStatus(id, "failed");
      } else {
        throw new Error(reply.message);
      }
    }
  });

  // Socket.IO menyambung lagi sendiri kalau jaringan putus, tetapi tidak kalau server menolak
  // atau memutus. Untuk itu dicoba lagi di sini, dengan token baru.
  let stopped = false;
  let retryDelay = FIRST_RETRY_MS;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  function retryIfRejected() {
    if (stopped || socket.active) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      renewToken = true;
      socket.connect();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
  }

  socket.on("connect", () => {
    retryDelay = FIRST_RETRY_MS;
    onOnlineChange?.(true);
    sync.runNow();
    outbox.runNow();
  });
  socket.on("disconnect", () => {
    onOnlineChange?.(false);
    retryIfRejected();
  });
  socket.on("connect_error", retryIfRejected);
  // Kalau gagal mengambil pesan yang terlewat, sinkron mengulanginya sampai berhasil.
  socket.on("message:new", (message, reply) => {
    reply({ visible: isVisible() });
    receive(message).catch(() => sync.run());
  });

  socket.on("conversation:updated", ({ conversation, messages }) => {
    inOrder(conversation.id, async () => {
      await store.saveConversations([conversation]);
      for (const message of messages) {
        if (!(await store.receive(message))) return catchUp(conversation.id);
      }
    }).catch(() => sync.run());
  });

  return {
    start() {
      socket.connect();
    },

    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      sync.stop();
      outbox.stop();
      socket.disconnect();
    },

    /** Untuk percakapan yang baru dibuka, dibuat, atau diubah dari perangkat ini. */
    async addConversation(conversation: Conversation) {
      await store.saveConversations([conversation]);
      syncConversation(conversation).catch(() => sync.run());
    },

    /** Selesai begitu pesan tersimpan di perangkat. Pengirimannya berjalan sendiri. */
    async send(conversationId: string, text: string) {
      const message: LocalMessage = {
        id: createId(),
        conversationId,
        senderId: userId,
        kind: "text",
        enc: 0,
        payload: packText(text),
        createdAt: new Date().toISOString(),
        status: "pending",
      };
      await store.addPending(message);
      outbox.run();
    },

    async resend(messageId: string) {
      await store.setStatus(messageId, "pending");
      outbox.run();
    },

    loadOlder(conversationId: string) {
      return inOrder(conversationId, async () => {
        const conversation = await store.getConversation(conversationId);
        if (!conversation?.hasOlder || conversation.firstSeq === undefined) return;
        const page = await api.listMessages(conversationId, { before: conversation.firstSeq });
        await store.saveOlder(conversationId, page);
      });
    },
  };
}

export type ChatClient = ReturnType<typeof createChatClient>;
