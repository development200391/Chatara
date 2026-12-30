import type { ClientEvents, Message, Presence, ServerEvents } from "@chatara/shared";
import type { Socket } from "socket.io-client";
import { formatDay, formatTime } from "./dates.ts";
import { senderNameOf } from "./group.ts";
import type { LocalConversation } from "./store.ts";

const TYPING_EVERY_MS = 3000;
/** Setelah mengirim pesan. Server mengabaikan yang berjarak kurang dari setengah detik. */
const TYPING_AGAIN_MS = 1000;
/** Sedikit lebih lama dari dua kabar, supaya tidak berkedip kalau satu kabar terlambat. */
const TYPING_SHOWN_MS = 7000;
const NOBODY: string[] = [];

/**
 * Status online dan sedang mengetik. Hanya di memori dan kosong selama terputus, karena status
 * yang lama lebih menyesatkan daripada tidak ada.
 */
export function createActivity(
  socket: Socket<ServerEvents, ClientEvents>,
  isVisible: () => boolean,
) {
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  let watching: string | undefined;
  let presence: Presence | undefined;

  /** Yang sedang mengetik di setiap percakapan. */
  const typists = new Map<string, string[]>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const typistsIn = (conversationId: string) => typists.get(conversationId) ?? NOBODY;
  let lastTyping = { conversationId: "", time: 0, wait: 0 };

  function stopTyping(conversationId: string, userId: string) {
    const key = `${conversationId} ${userId}`;
    if (!timers.has(key)) return;
    clearTimeout(timers.get(key));
    timers.delete(key);
    typists.set(
      conversationId,
      typistsIn(conversationId).filter((id) => id !== userId),
    );
    notify();
  }

  function clear() {
    presence = undefined;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    typists.clear();
    notify();
  }

  const reportVisibility = () => {
    if (socket.connected) socket.emit("presence:active", isVisible());
  };

  socket.on("connect", () => {
    reportVisibility();
    if (watching) socket.emit("presence:watch", watching);
  });
  socket.on("disconnect", clear);
  socket.on("presence", (next) => {
    if (next.userId !== watching) return;
    presence = next;
    notify();
  });
  socket.on("typing", ({ conversationId, userId }) => {
    const key = `${conversationId} ${userId}`;
    const isNew = !timers.has(key);
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => stopTyping(conversationId, userId), TYPING_SHOWN_MS),
    );
    if (!isNew) return;
    typists.set(conversationId, [...typistsIn(conversationId), userId]);
    notify();
  });

  return {
    /** Dipanggil setiap aplikasinya mulai atau berhenti terlihat. */
    reportVisibility,

    /** Melihat status satu orang. Hasilnya fungsi untuk berhenti. */
    watch(userId: string) {
      watching = userId;
      presence = undefined;
      if (socket.connected) socket.emit("presence:watch", userId);
      return () => {
        // Layar berikutnya bisa sudah melihat orang lain sebelum layar ini ditutup.
        if (watching !== userId) return;
        watching = undefined;
        presence = undefined;
        if (socket.connected) socket.emit("presence:watch", null);
      };
    },

    /** `undefined` kalau belum diketahui. */
    presenceOf: (userId: string) => (presence?.userId === userId ? presence : undefined),

    /** Dipanggil setiap tulisannya berubah. */
    reportTyping(conversationId: string) {
      const isSame = lastTyping.conversationId === conversationId;
      const isTooSoon = isSame && Date.now() - lastTyping.time < lastTyping.wait;
      if (isTooSoon || !socket.connected) return;
      lastTyping = { conversationId, time: Date.now(), wait: TYPING_EVERY_MS };
      socket.emit("typing", conversationId);
    },

    /** Pesan yang datang menghapus tanda mengetik, jadi tulisan berikutnya dikabarkan lagi. */
    resetTyping() {
      lastTyping.wait = TYPING_AGAIN_MS;
    },

    typistsIn,

    /** Dipanggil setiap ada pesan baru. */
    noteMessage({ conversationId, senderId }: Message) {
      stopTyping(conversationId, senderId);
      // Bisa jadi statusnya baru boleh dilihat: ini balasan pertamanya, atau ia memperlihatkannya
      // lagi setelah disembunyikan.
      if (senderId === watching && !describePresence(presence)) {
        socket.emit("presence:watch", senderId);
      }
    },

    clear,

    /** Dipanggil setiap ada yang berubah. Hasilnya fungsi untuk berhenti. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type Activity = ReturnType<typeof createActivity>;

/** `undefined` kalau tidak ada yang bisa ditampilkan. */
export function describePresence(presence: Presence | undefined, now = new Date()) {
  if (presence?.isOnline) return "online";
  if (!presence?.lastSeenAt) return undefined;
  const day = formatDay(presence.lastSeenAt, now);
  const time = formatTime(presence.lastSeenAt);
  if (day === "Hari ini") return `terakhir dilihat ${time}`;
  return `terakhir dilihat ${day === "Kemarin" ? "kemarin" : day}, ${time}`;
}

/** Penjelasan di bawah tombol pengaturannya. */
export const activityHint = (isShown: boolean) =>
  isShown
    ? "Teman chat bisa melihat saat kamu online, terakhir dilihat, dan sedang mengetik."
    : "Teman chat tidak melihat statusmu, dan kamu juga tidak melihat status mereka.";

/** `undefined` kalau tidak ada yang mengetik. */
export function describeTyping(conversation: LocalConversation, userIds: string[]) {
  if (userIds.length === 0) return undefined;
  if (conversation.type === "direct") return "sedang mengetik";
  const names = userIds.map((id) => senderNameOf(conversation, id));
  const who = names.length > 2 ? `${names.length} orang` : names.join(" dan ");
  return `${who} sedang mengetik`;
}
