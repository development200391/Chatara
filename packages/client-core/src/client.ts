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
  type SendReply,
  type ServerEvents,
  sendReplySchema,
  type User,
} from "@chatara/shared";
import { io, type Socket } from "socket.io-client";
import { createActivity } from "./activity.ts";
import { ApiFailure } from "./api.ts";
import { type CallMedia, createCalls } from "./calls.ts";
import type { Cipher } from "./cipher.ts";
import { listen } from "./events.ts";
import { createFileSecret, keepsOrder, type NewAttachment, packFile, unpackFile } from "./file.ts";
import { hasAccount } from "./group.ts";
import { createId, createIdAfter } from "./id.ts";
import type { Keyring } from "./keyring.ts";
import { closedNoteOf } from "./labels.ts";
import { memberOf, withReceipt } from "./receipts.ts";
import {
  countsAsUnread,
  isFromMember,
  isHeld,
  isOpened,
  isOutdated,
  isPlausible,
  recipientsOf,
} from "./rules.ts";
import { createSignals } from "./signals.ts";
import type { ChatStore, LocalConversation, LocalMessage, UnsentStatus } from "./store.ts";
import { packText } from "./text.ts";
import { createTransfers, type FileApi, type FileTransport, transferName } from "./transfers.ts";
import { createWorker } from "./worker.ts";

const SYNC_AT_ONCE = 5;
const REPLY_TIMEOUT_MS = 10_000;
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
const REPORT_DELAY_MS = 250;
const RECEIPT_DELAY_MS = 100;
/** Percobaan mengirim lagi, kalau daftar perangkatnya berubah tepat saat pesannya dikunci. */
const SEAL_ATTEMPTS = 3;

/** Kegagalan yang tidak akan berhasil walau dikirim ulang. */
const permanentErrors: ErrorCode[] = ["invalid_request", "not_found", "forbidden"];
/** Batas harian file baru pulih besok, jadi pengguna yang menentukan kapan diulang. */
const permanentUploadErrors: ApiFailure["code"][] = [...permanentErrors, "rate_limited"];

/**
 * Kegagalan sebelum pesannya terkirim, dalam bentuk jawaban yang sama. Kalau jaringannya yang mati,
 * percakapan lain juga tidak akan terkirim.
 */
function toReply(error: unknown): SendReply {
  const { code, message } =
    error instanceof ApiFailure ? error : { code: "internal" as const, message: String(error) };
  if (code === "offline") throw error;
  return { ok: false, error: code, message };
}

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
  cipher: Cipher;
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
  cipher,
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
  const signals = createSignals({ userId, store, cipher });
  const calls = createCalls(socket, { media, isVisible, signals });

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
  const removePhotos = (ids: string[]) =>
    Promise.allSettled(
      ids.map((id) => {
        transfers.cancel(transferName({ id }));
        return files.removePhoto(id);
      }),
    );

  /**
   * Isi pesan yang dihapus juga hilang dari perangkat ini. Dipanggil sebelum pesan `delete`-nya
   * disimpan, supaya diulang kalau aplikasinya mati di tengah jalan.
   */
  async function eraseTargets(received: Omit<Message, "seq">[]) {
    const deletes = received.filter((message) => message.kind === "delete" && isOpened(message));
    if (deletes.length > 0) await removeFiles(await store.erase(deletes));
  }

  /** Tersambung, dan kunci akunnya sudah ada di perangkat ini. */
  const isReady = () => socket.connected && keyring.state() === "ready";

  /**
   * Membuka pesan dari satu percakapan. Yang tidak dari anggotanya dibiarkan terkunci. Catatan grup
   * ditulis server, jadi tidak perlu dicocokkan.
   */
  async function openMessages<Each extends Omit<Message, "seq"> & { seq?: number }>(
    conversationId: string,
    messages: Each[],
  ): Promise<Each[]> {
    const conversation = await store.getConversation(conversationId);
    const genuine = messages.filter(
      (each) => each.kind === "system" || (conversation && isFromMember(conversation, each)),
    );
    const opened = new Map((await cipher.open(genuine)).map((each) => [each.id, each]));
    return messages.map((each) => opened.get(each.id) ?? { ...each, enc: 1 });
  }

  /** Mengambil satu halaman pesan, dengan isi yang sudah dibuka. */
  async function fetchPage(conversationId: string, query: MessagesQuery): Promise<MessagePage> {
    const page = await api.listMessages(conversationId, query);
    return { ...page, messages: await openMessages(conversationId, page.messages) };
  }

  /** Mengambil pesan yang lebih lama, sampai ada yang bisa ditampilkan. */
  async function fetchOlder(conversationId: string) {
    let hasMore = true;
    while (hasMore) {
      const conversation = await store.getConversation(conversationId);
      if (!conversation?.hasOlder || conversation.firstSeq === undefined) return;
      const page = await fetchPage(conversationId, { before: conversation.firstSeq });
      await store.saveOlder(conversationId, page);
      hasMore = page.hasMore && hasOnlyChanges(page);
    }
  }

  /** Mengambil semua pesan setelah nomor terakhir yang dimiliki. */
  async function catchUp(conversationId: string) {
    let hasMore = true;
    while (hasMore) {
      const after = (await store.getConversation(conversationId))?.syncedSeq;
      const page = await fetchPage(conversationId, after === undefined ? {} : { after });
      await eraseTargets(page.messages);
      await store.saveNewer(conversationId, page);
      // Halaman pertama berisi pesan terbaru, dan sisanya adalah pesan lama.
      hasMore = after !== undefined && page.hasMore;
      if (after === undefined && hasOnlyChanges(page)) await fetchOlder(conversationId);
    }
  }

  async function catchUpTo({ id, lastSeq }: Conversation) {
    const syncedSeq = (await store.getConversation(id))?.syncedSeq;
    if (syncedSeq === undefined || syncedSeq < lastSeq) await catchUp(id);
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

  /** Menyimpan pesan yang isinya sudah dibuka. */
  async function accept(message: Message) {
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
  }

  const receive = (message: Message) =>
    inOrder(message.conversationId, async () => {
      for (const opened of await openMessages(message.conversationId, [message])) {
        await accept(opened);
      }
    });

  const syncConversation = (conversation: Conversation) =>
    inOrder(conversation.id, async () => {
      const { id } = conversation;
      await catchUpTo(conversation);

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

  /**
   * Hasilnya `false` kalau ada yang basi, jadi tidak disimpan dan harus diambil ulang. Dua
   * perubahan yang hampir bersamaan bisa sampai terbalik.
   */
  async function saveConversations(conversations: Conversation[], notes: Message[] = []) {
    isListOutdated = true;
    await removePhotos(await store.saveConversations(conversations, notes));
    for (const conversation of conversations) {
      if (isOutdated(await store.getConversation(conversation.id), conversation)) return false;
    }
    return true;
  }

  /** Diambil ulang kalau isinya bisa lebih lama daripada yang baru saja disimpan. */
  async function listConversations(): Promise<Conversation[]> {
    isListOutdated = false;
    const conversations = await api.listConversations();
    if (isListOutdated) return listConversations();
    return conversations.filter((each) => isPlausible(each, userId));
  }

  /** Pesan dari chat baru, yang percakapannya masih diambil dari server. */
  const unannounced = new Set<Message>();

  async function announce(message: Message) {
    if (await store.getConversation(message.conversationId)) onUnseenMessage?.(message);
    else unannounced.add(message);
  }

  const keys = createWorker(keyring.sync);

  const backup = createWorker(async () => {
    if (isReady()) await cipher.saveBackups();
  });

  /** Mengambil kunci yang baru sampai, lalu membuka pesan yang tadinya belum bisa dibuka. */
  const unlocker = createWorker(async () => {
    if (!isReady()) return;
    await cipher.receiveKeys();
    const locked = await store.listLocked();
    for (const id of new Set(locked.map(({ conversationId }) => conversationId))) {
      await inOrder(id, async () => {
        const messages = locked.filter(({ conversationId }) => conversationId === id);
        const opened = (await openMessages(id, messages)).filter(isOpened);
        await eraseTargets(opened);
        await store.unlock(opened);
      });
    }
    backup.run();
  });

  /** Dijalankan setelah ada anggota baru yang diakui: pesannya dibuka, dan antreannya jalan lagi. */
  function handleMembers() {
    unlocker.run();
    outbox.run();
  }

  const sync = createWorker(async () => {
    if (!isReady()) return;
    const conversations = await listConversations();
    const isFresh = await saveConversations(conversations);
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
    handleMembers();
    if (!isFresh) throw new Error("Daftar percakapannya sudah lama");
  });

  async function emitMessage(message: NewMessage): Promise<SendReply> {
    try {
      const reply = await socket.timeout(REPLY_TIMEOUT_MS).emitWithAck("message:send", message);
      return sendReplySchema.parse(reply);
    } catch (error) {
      // Tidak dijawab berarti jaringannya mati tanpa ketahuan. Diputus supaya langsung
      // menyambung ulang, karena Socket.IO sendiri baru sadar setelah puluhan detik.
      socket.io.engine?.close();
      throw new ApiFailure("offline", String(error));
    }
  }

  /** Mengunci dan mengirim satu pesan. */
  async function deliver(
    message: Omit<Message, "seq">,
    conversation: LocalConversation | undefined,
  ): Promise<SendReply> {
    const { id, conversationId, kind, targetId } = message;
    const file = unpackFile(message);
    const memberIds = conversation ? recipientsOf(conversation) : [];
    for (let attempt = 1; ; attempt++) {
      const reply = await emitMessage({
        ...(await cipher.seal(message, memberIds)),
        id,
        conversationId,
        kind: kind as NewMessage["kind"],
        ...(targetId && { targetId }),
        ...(file && { fileId: file.id }),
      });
      if (reply.ok || reply.error !== "conflict" || attempt === SEAL_ATTEMPTS) return reply;
      cipher.forgetRoster(conversationId);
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
      let { payload } = message;
      try {
        if (file) {
          const digest = await transfers.upload(file);
          payload = packFile({ ...file, secret: { ...file.secret, digest } });
          status = "pending";
        }
      } catch (error) {
        if (!(error instanceof ApiFailure && permanentUploadErrors.includes(error.code)))
          throw error;
      }
      await store.setStatus(message.id, status, payload);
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
    /** Percakapan yang pesannya belum bisa dikirim. Yang lain tidak ikut menunggu. */
    const stuck = new Set<string>();
    let failure: Error | undefined;
    const reject = async ({ id, kind }: Pick<LocalMessage, "id" | "kind">) => {
      await store.setStatus(id, "failed");
      // Edit atau hapus yang ditolak dibatalkan, jadi pesannya kembali seperti semula.
      if (isChangeKind(kind)) await store.removeUnsent(id);
    };
    for (const { seq: _, status, ...message } of await store.listOutbox()) {
      if (!isReady()) return;
      const { conversationId } = message;
      if (stuck.has(conversationId)) continue;
      const file = unpackFile(message);
      if (status === "uploading") {
        if (file && keepsOrder(file)) uploading.add(conversationId);
        continue;
      }
      // Foto yang dipilih bersama tetap berurutan. Teks tidak perlu menunggu foto.
      if (file && uploading.has(conversationId)) continue;
      const conversation = await store.getConversation(conversationId);
      if (conversation && closedNoteOf(conversation, userId)) {
        await reject(message);
        continue;
      }
      // Menunggu catatan masuknya sampai, atau pengguna menyetujuinya.
      if (conversation && isHeld(conversation)) {
        stuck.add(conversationId);
        continue;
      }
      const reply = await deliver(message, conversation).catch(toReply);

      if (reply.ok) {
        const { seq, createdAt } = reply;
        await inOrder(conversationId, async () => {
          const { syncedSeq = 0 } = (await store.getConversation(conversationId)) ?? {};
          await accept({ ...message, seq, createdAt });
          // Biasanya sudah ikut tersinkron, dan ini tidak mengubah apa pun. Kalau belum, nomornya
          // milik pesan lain, jadi pesan ini tidak bisa ditempatkan di chat.
          if (seq <= syncedSeq) await reject(message);
        });
      } else if (permanentErrors.includes(reply.error)) {
        await reject(message);
      } else {
        stuck.add(conversationId);
        failure ??= new Error(reply.message);
      }
    }
    // Pesannya bisa memakai kunci percakapan yang baru dibuat.
    backup.run();
    if (failure) throw failure;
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

  function startWork() {
    if (!isReady()) return;
    cipher.searchAgain();
    unlocker.runNow();
    sync.runNow();
    outbox.runNow();
    uploader.runNow();
  }
  // Perangkat baru menunggu sampai kunci akunnya didapat.
  const stopWaiting = keyring.subscribe(startWork);

  socket.on("connect", () => {
    retryDelay = FIRST_RETRY_MS;
    onOnlineChange?.(true);
    keys.runNow();
    startWork();
  });
  socket.on("disconnect", () => {
    onOnlineChange?.(false);
    retryIfRejected();
  });
  socket.on("connect_error", retryIfRejected);
  // Kalau gagal mengambil pesan yang terlewat, sinkron mengulanginya sampai berhasil.
  listen(socket, "message:new", (message, reply) => {
    const visible = isVisible();
    reply({ visible });
    if (!isReady()) return;
    activity.noteMessage(message);
    receive(message)
      .catch(() => sync.run())
      .then(() => {
        if (!visible && countsAsUnread(message, userId)) return announce(message);
      });
  });

  socket.on("envelopes:new", unlocker.run);

  listen(socket, "conversation:updated", ({ conversation, messages }) => {
    if (!isReady() || !isPlausible(conversation, userId)) return;
    inOrder(conversation.id, async () => {
      // Tidak ditunggu, karena sinkronnya memakai antrean yang sama.
      if (!(await saveConversations([conversation], messages))) sync.run();
      await catchUpTo(conversation);
      handleMembers();
    }).catch(() => sync.run());
  });

  listen(socket, "user:updated", (user) => {
    if (user.id === userId && hasAccount(user)) onProfileChange?.(user);
    isListOutdated = true;
    store
      .saveUser(user)
      .then(removePhotos)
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
  listen(socket, "receipt:new", (receipt) => {
    receipts.push(receipt);
    receiptTimer ??= setTimeout(saveReceipts, RECEIPT_DELAY_MS);
  });

  /** Menyimpan pesan baru di perangkat. Pengirimannya berjalan sendiri setelah itu. */
  const addMessage = (
    conversationId: string,
    content: Pick<LocalMessage, "kind" | "targetId" | "payload" | "status">,
    id = createId(),
  ) =>
    store.addPending({
      ...content,
      id,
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
    securityCode: cipher.securityCode,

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
      stopWaiting();
      keys.stop();
      backup.stop();
      unlocker.stop();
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
      const known = await store.getConversation(conversation.id);
      if (!isPlausible(conversation, userId, known)) throw new Error("Anggotanya tidak wajar");
      if (!(await saveConversations([conversation]))) return sync.run();
      syncConversation(conversation).then(handleMembers, () => sync.run());
    },

    /** Pengguna menyetujui anggota grup yang muncul tanpa catatan, sebatas yang terlihat olehnya. */
    async acceptMembers(conversationId: string, ids: string[]) {
      await store.acceptMembers(conversationId, ids);
      handleMembers();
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
    async sendFile(conversationId: string, file: NewAttachment, targetId: string | null = null) {
      const payload = packFile({ ...file, secret: createFileSecret() });
      const content = { kind: file.kind, targetId, payload, status: "uploading" } as const;
      await addMessage(conversationId, content, file.id);
      uploader.run();
    },

    /** Hanya untuk teks yang sudah terkirim. */
    async edit({ id, conversationId, editId }: LocalMessage, text: string) {
      const payload = packText(text);
      const content = { kind: "edit", targetId: id, payload, status: "pending" } as const;
      // Yang berlaku adalah edit dengan ID terbesar.
      await addMessage(conversationId, content, editId && createIdAfter(editId));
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
        await transfers.upload({ id, size });
        await attach(id);
      } catch (error) {
        await files.removePhoto(id);
        throw error;
      }
    },

    loadOlder: (conversationId: string) =>
      inOrder(conversationId, () => fetchOlder(conversationId)),
  };
}

export type ChatClient = ReturnType<typeof createChatClient>;
