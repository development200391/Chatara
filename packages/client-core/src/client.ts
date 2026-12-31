import {
  type ClientEvents,
  type Conversation,
  type ErrorCode,
  isChangeKind,
  type MemberReceipt,
  type Message,
  type MessagePage,
  type MessagesQuery,
  type NewMessage,
  type Receipt,
  type ServerEvents,
  type User,
} from "@chatara/shared";
import { io, type Socket } from "socket.io-client";
import { createActivity } from "./activity.ts";
import { ApiFailure } from "./api.ts";
import { type CallMedia, createCalls } from "./calls.ts";
import { type Attachment, keepsOrder, packFile, unpackFile } from "./file.ts";
import { createId } from "./id.ts";
import type { Keyring } from "./keyring.ts";
import { memberOf, withReceipt } from "./receipts.ts";
import { countsAsUnread } from "./rules.ts";
import type { ChatStore, LocalMessage, UnsentStatus } from "./store.ts";
import { packText } from "./text.ts";
import { createTransfers, type FileApi, type FileTransport } from "./transfers.ts";
import { createWorker } from "./worker.ts";

const SYNC_AT_ONCE = 5;
const REPLY_TIMEOUT_MS = 10_000;
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
const REPORT_DELAY_MS = 250;
const RECEIPT_DELAY_MS = 100;

/** Kegagalan yang tidak akan berhasil walau dikirim ulang. */
const permanentErrors: ErrorCode[] = ["invalid_request", "not_found", "forbidden"];
/** Batas harian file baru pulih besok, jadi pengguna yang menentukan kapan diulang. */
const permanentUploadErrors: ApiFailure["code"][] = [...permanentErrors, "rate_limited"];

/** Edit dan hapus tidak menambah apa pun di layar. */
const hasOnlyChanges = ({ messages }: MessagePage) =>
  messages.every(({ kind }) => isChangeKind(kind));

/** Permintaan ke server yang dibutuhkan. Cara loginnya berbeda di web dan mobile. */
export interface ChatApi extends FileApi {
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
  keyring: Keyring;
  files: FileTransport;
  onOnlineChange?: (online: boolean) => void;
  /** Profil sendiri diubah, bisa juga dari perangkat lain. */
  onProfileChange?: (user: User) => void;
  /** Apakah aplikasinya sedang terlihat. Kalau tidak, server mengirim notifikasi. */
  isVisible: () => boolean;
  /**
   * Ada pesan baru dari orang lain selama aplikasinya tidak terlihat. Percakapannya sudah
   * tersimpan. Untuk aplikasi yang menampilkan notifikasinya sendiri.
   */
  onUnseenMessage?: ((message: Message) => void) | undefined;
  /** Tanpa ini, perangkatnya tidak bisa menelepon atau ditelepon. */
  media?: CallMedia | undefined;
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
  keyring,
  files,
  onOnlineChange,
  onProfileChange,
  isVisible,
  onUnseenMessage,
  media,
}: ChatClientOptions) {
  let renewToken = false;
  const socket: Socket<ServerEvents, ClientEvents> = io(url, {
    autoConnect: false,
    forceNew: true,
    transports: ["websocket"],
    // Saat berganti jaringan, percobaan pertama bisa menggantung.
    timeout: REPLY_TIMEOUT_MS,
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

  const activity = createActivity(socket, isVisible);
  const calls = createCalls(socket, { media, isVisible });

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

  const removeFiles = (ids: string[]) =>
    Promise.allSettled(
      ids.map((id) => {
        transfers.cancel(id);
        return files.remove(id);
      }),
    );

  /**
   * Isi pesan yang dihapus juga hilang dari perangkat ini. Dipanggil sebelum pesan `delete`-nya
   * disimpan, supaya diulang kalau aplikasinya mati di tengah jalan.
   */
  async function eraseTargets(received: Message[]) {
    const ids = received.flatMap(({ kind, targetId }) =>
      kind === "delete" && targetId ? [targetId] : [],
    );
    if (ids.length > 0) await removeFiles(await store.erase(ids));
  }

  /** Mengambil pesan yang lebih lama, sampai ada yang bisa ditampilkan. */
  async function fetchOlder(conversationId: string) {
    let hasMore = true;
    while (hasMore) {
      const conversation = await store.getConversation(conversationId);
      if (!conversation?.hasOlder || conversation.firstSeq === undefined) return;
      const page = await api.listMessages(conversationId, { before: conversation.firstSeq });
      await store.saveOlder(conversationId, page);
      hasMore = page.hasMore && hasOnlyChanges(page);
    }
  }

  /** Mengambil semua pesan setelah nomor terakhir yang dimiliki. */
  async function catchUp(conversationId: string) {
    let hasMore = true;
    while (hasMore) {
      const after = (await store.getConversation(conversationId))?.syncedSeq;
      const page = await api.listMessages(conversationId, after === undefined ? {} : { after });
      await eraseTargets(page.messages);
      await store.saveNewer(conversationId, page);
      // Halaman pertama berisi pesan terbaru, dan sisanya adalah pesan lama.
      hasMore = after !== undefined && page.hasMore;
      if (after === undefined && hasOnlyChanges(page)) await fetchOlder(conversationId);
    }
  }

  // Ditampung sebentar, supaya beberapa pesan di grup yang ramai cukup dikabarkan sekali. Pesan
  // yang langsung dibaca juga tidak perlu dikabarkan "sampai" lebih dulu.
  const unreported = new Map<string, { deliveredSeq: number; readSeq: number }>();
  let reportTimer: ReturnType<typeof setTimeout> | undefined;
  function report(receipt: Receipt) {
    const { conversationId } = receipt;
    const known = unreported.get(conversationId) ?? { deliveredSeq: 0, readSeq: 0 };
    unreported.set(conversationId, withReceipt(known, receipt));
    reportTimer ??= setTimeout(sendReports, REPORT_DELAY_MS);
  }
  function sendReports() {
    reportTimer = undefined;
    const reports = [...unreported];
    unreported.clear();
    // Kalau sedang terputus, dikabarkan saat sinkron berikutnya.
    if (!socket.connected) return;
    for (const [conversationId, { deliveredSeq, readSeq }] of reports) {
      if (readSeq > 0) socket.emit("receipt:send", { conversationId, type: "read", seq: readSeq });
      if (deliveredSeq > readSeq) {
        socket.emit("receipt:send", { conversationId, type: "delivered", seq: deliveredSeq });
      }
    }
  }

  const receive = (message: Message) =>
    inOrder(message.conversationId, async () => {
      const { conversationId, seq, senderId } = message;
      await eraseTargets([message]);
      const isNext = await store.receive(message);
      if (isNext || (await store.getConversation(conversationId))) {
        if (!isNext) await catchUp(conversationId);
        if (senderId !== userId) report({ conversationId, type: "delivered", seq });
      } else {
        // Chat baru dari orang lain: ambil dulu daftar percakapannya.
        sync.run();
      }
    });

  const syncConversation = (conversation: Conversation) =>
    inOrder(conversation.id, async () => {
      const { id, lastSeq } = conversation;
      const syncedSeq = (await store.getConversation(id))?.syncedSeq;
      if (syncedSeq === undefined || syncedSeq < lastSeq) await catchUp(id);

      // Dibandingkan dengan catatan server, karena kabar sebelumnya bisa hilang di jalan.
      const reported = memberOf(conversation, userId);
      const known = await store.getConversation(id);
      const own = known && memberOf(known, userId);
      if (!reported || !own) return;
      if (own.readSeq > reported.readSeq) {
        report({ conversationId: id, type: "read", seq: own.readSeq });
      }
      if ((known.syncedSeq ?? 0) > reported.deliveredSeq) {
        report({ conversationId: id, type: "delivered", seq: known.syncedSeq ?? 0 });
      }
    });

  /** Ada profil atau percakapan yang berubah sejak daftar percakapan mulai diambil. */
  let isListOutdated = false;

  const saveConversations = async (conversations: Conversation[]) => {
    isListOutdated = true;
    await removeFiles(await store.saveConversations(conversations));
  };

  /** Diambil ulang kalau isinya bisa lebih lama daripada yang baru saja disimpan. */
  async function listConversations(): Promise<Conversation[]> {
    isListOutdated = false;
    const conversations = await api.listConversations();
    return isListOutdated ? listConversations() : conversations;
  }

  /** Pesan dari chat baru, yang percakapannya masih diambil dari server. */
  const unannounced = new Set<Message>();

  async function announce(message: Message) {
    if (await store.getConversation(message.conversationId)) onUnseenMessage?.(message);
    else unannounced.add(message);
  }

  const keys = createWorker(keyring.sync);

  const sync = createWorker(async () => {
    const conversations = await listConversations();
    await saveConversations(conversations);
    for (const message of unannounced) {
      unannounced.delete(message);
      onUnseenMessage?.(message);
    }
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

  const transfers = createTransfers(api, files);
  /** Satu untuk setiap pesan yang filenya belum sampai, dan masing-masing mencoba lagi sendiri. */
  const uploads = new Map<string, ReturnType<typeof createWorker>>();

  function createUpload(message: LocalMessage) {
    let finished = false;
    return createWorker(async () => {
      if (finished) return;
      const file = unpackFile(message);
      let status: UnsentStatus = "failed";
      try {
        if (file) {
          await transfers.upload(file.id, file.size);
          status = "pending";
        }
      } catch (error) {
        if (!(error instanceof ApiFailure && permanentUploadErrors.includes(error.code)))
          throw error;
      }
      await store.setStatus(message.id, status);
      finished = true;
      uploads.delete(message.id);
      outbox.run();
    });
  }

  const uploader = createWorker(async () => {
    for (const message of await store.listOutbox()) {
      if (stopped) return;
      if (message.status !== "uploading") continue;
      const upload = uploads.get(message.id) ?? createUpload(message);
      uploads.set(message.id, upload);
      upload.runNow();
    }
  });

  // Satu per satu, supaya urutannya sama dengan urutan menulisnya.
  const outbox = createWorker(async () => {
    /** Percakapan yang masih punya foto atau pesan suara untuk diunggah. */
    const uploading = new Set<string>();
    for (const message of await store.listOutbox()) {
      if (!socket.connected) return;
      const { id, conversationId, kind, targetId, enc, payload } = message;
      const file = unpackFile(message);
      if (message.status === "uploading") {
        if (file && keepsOrder(file)) uploading.add(conversationId);
        continue;
      }
      // Foto yang dipilih bersama tetap berurutan. Teks tidak perlu menunggu foto.
      if (file && uploading.has(conversationId)) continue;
      const reply = await deliver({
        id,
        conversationId,
        kind: kind as NewMessage["kind"],
        enc: 0,
        payload,
        ...(targetId && { targetId }),
        ...(file && { fileId: file.id }),
      });

      if (reply.ok) {
        const { senderId } = message;
        const { seq, createdAt } = reply;
        await receive({
          id,
          conversationId,
          seq,
          senderId,
          kind,
          targetId,
          enc,
          payload,
          createdAt,
        });
      } else if (permanentErrors.includes(reply.error)) {
        await store.setStatus(id, "failed");
        // Edit atau hapus yang ditolak dibatalkan, jadi pesannya kembali seperti semula.
        if (isChangeKind(kind)) await store.removeUnsent(id);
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
    keys.runNow();
    sync.runNow();
    outbox.runNow();
    uploader.runNow();
  });
  socket.on("disconnect", () => {
    onOnlineChange?.(false);
    retryIfRejected();
  });
  socket.on("connect_error", retryIfRejected);
  // Kalau gagal mengambil pesan yang terlewat, sinkron mengulanginya sampai berhasil.
  socket.on("message:new", (message, reply) => {
    const visible = isVisible();
    reply({ visible });
    activity.noteMessage(message);
    receive(message)
      .catch(() => sync.run())
      .then(() => {
        if (!visible && countsAsUnread(message, userId)) return announce(message);
      });
  });

  socket.on("conversation:updated", ({ conversation, messages }) => {
    inOrder(conversation.id, async () => {
      await saveConversations([conversation]);
      for (const message of messages) {
        if (!(await store.receive(message))) return catchUp(conversation.id);
      }
    }).catch(() => sync.run());
  });

  socket.on("user:updated", (user) => {
    if (user.id === userId) onProfileChange?.(user);
    isListOutdated = true;
    store
      .saveUser(user)
      .then(removeFiles)
      .catch(() => sync.run());
  });

  // Satu pesan di grup besar menghasilkan puluhan kabar yang datang hampir bersamaan. Kalau
  // disimpan satu per satu, tampilannya juga digambar ulang puluhan kali.
  let receipts: MemberReceipt[] = [];
  let receiptTimer: ReturnType<typeof setTimeout> | undefined;
  function saveReceipts() {
    const received = receipts;
    receipts = [];
    receiptTimer = undefined;
    // Kalau gagal disimpan, nomornya ikut di sinkron berikutnya.
    store.saveReceipts(received).catch(() => {});
  }
  socket.on("receipt:new", (receipt) => {
    receipts.push(receipt);
    receiptTimer ??= setTimeout(saveReceipts, RECEIPT_DELAY_MS);
  });

  /** Menyimpan pesan baru di perangkat. Pengirimannya berjalan sendiri setelah itu. */
  const addMessage = (
    conversationId: string,
    content: Pick<LocalMessage, "kind" | "targetId" | "payload" | "status">,
  ) =>
    store.addPending({
      ...content,
      id: createId(),
      conversationId,
      senderId: userId,
      enc: 0,
      createdAt: new Date().toISOString(),
    });

  return {
    transfers,
    activity,
    calls,
    keyring,

    start() {
      socket.connect();
    },

    /** Dipanggil setiap aplikasinya mulai atau berhenti terlihat. */
    handleVisibility() {
      activity.reportVisibility();
      if (stopped || socket.connected || !isVisible()) return;
      // Sambungan aplikasi yang tersembunyi sering diputus sistemnya. Begitu dibuka lagi, tidak
      // perlu menunggu giliran percobaan berikutnya.
      clearTimeout(retryTimer);
      retryDelay = FIRST_RETRY_MS;
      socket.disconnect().connect();
    },

    stop() {
      stopped = true;
      calls.leave();
      clearTimeout(retryTimer);
      clearTimeout(receiptTimer);
      clearTimeout(reportTimer);
      keys.stop();
      sync.stop();
      outbox.stop();
      uploader.stop();
      for (const upload of uploads.values()) upload.stop();
      transfers.cancelAll();
      socket.disconnect();
      activity.clear();
    },

    /** Untuk percakapan yang baru dibuka, dibuat, atau diubah dari perangkat ini. */
    async addConversation(conversation: Conversation) {
      await saveConversations([conversation]);
      syncConversation(conversation).catch(() => sync.run());
    },

    /**
     * Selesai begitu pesan tersimpan di perangkat. Pengirimannya berjalan sendiri. `targetId`
     * adalah pesan yang dibalas.
     */
    async send(conversationId: string, text: string, targetId: string | null = null) {
      await addMessage(conversationId, {
        kind: "text",
        targetId,
        payload: packText(text),
        status: "pending",
      });
      activity.resetTyping();
      outbox.run();
    },

    /** Filenya harus sudah tersimpan di perangkat ini. */
    async sendFile(conversationId: string, file: Attachment, targetId: string | null = null) {
      await addMessage(conversationId, {
        kind: file.kind,
        targetId,
        payload: packFile(file),
        status: "uploading",
      });
      uploader.run();
    },

    /** Hanya untuk teks yang sudah terkirim. */
    async edit({ id, conversationId }: LocalMessage, text: string) {
      await addMessage(conversationId, {
        kind: "edit",
        targetId: id,
        payload: packText(text),
        status: "pending",
      });
      activity.resetTyping();
      outbox.run();
    },

    /** Menghapus pesan yang sudah terkirim, untuk semua orang. */
    async remove({ id, conversationId }: LocalMessage) {
      await addMessage(conversationId, {
        kind: "delete",
        targetId: id,
        payload: "",
        status: "pending",
      });
      outbox.run();
    },

    async resend(message: LocalMessage) {
      const hasFile = unpackFile(message) !== undefined;
      await store.setStatus(message.id, hasFile ? "uploading" : "pending");
      (hasFile ? uploader : outbox).run();
    },

    /** Membatalkan pesan yang filenya sedang diunggah, atau menghapus yang gagal terkirim. */
    async discard(message: LocalMessage) {
      if (!(await store.removeUnsent(message.id))) return;
      uploads.get(message.id)?.stop();
      uploads.delete(message.id);
      const file = unpackFile(message);
      if (!file) return;
      transfers.cancel(file.id);
      await files.remove(file.id);
    },

    /** Dipanggil selama percakapannya terlihat di layar. */
    async markRead(conversationId: string) {
      const known = await store.getConversation(conversationId);
      const own = known && memberOf(known, userId);
      const seq = known?.syncedSeq ?? 0;
      if (!own || own.readSeq >= seq) return;
      const receipt = { conversationId, type: "read", seq } as const;
      await store.saveReceipts([{ ...receipt, userId }]);
      report(receipt);
    },

    /**
     * Mengunggah foto profil atau foto grup, lalu memasangnya dengan `attach`. Fotonya harus
     * sudah tersimpan di perangkat ini.
     */
    async uploadPhoto(
      { id, size }: { id: string; size: number },
      attach: (id: string) => Promise<void>,
    ) {
      try {
        await transfers.upload(id, size);
        await attach(id);
      } catch (error) {
        await files.remove(id);
        throw error;
      }
    },

    loadOlder: (conversationId: string) =>
      inOrder(conversationId, () => fetchOlder(conversationId)),
  };
}

export type ChatClient = ReturnType<typeof createChatClient>;
