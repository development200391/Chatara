import {
  type Conversation,
  isChangeKind,
  type MemberReceipt,
  type Message,
  type MessagePage,
  type User,
} from "@chatara/shared";
import { isMissedCall } from "./callRecord.ts";
import { memberOf, withReceipt } from "./receipts.ts";
import type { Chat, LocalConversation, LocalMessage } from "./store.ts";

// Aturan sinkron yang sama untuk IndexedDB dan SQLite. Isinya hanya perhitungan,
// jadi penyimpanannya tinggal menjalankan hasilnya di dalam satu transaksi.

/** Harus disimpan utuh atau tidak sama sekali. */
export interface Change {
  conversation: LocalConversation;
  messages: LocalMessage[];
}

const asSent = (message: Message): LocalMessage => ({ ...message, status: "sent" });

export function mergeConversation(
  known: LocalConversation | undefined,
  conversation: Conversation,
): LocalConversation {
  if (!known) {
    return {
      hasOlder: false,
      ...(conversation.lastSeq === 0 && { syncedSeq: 0 }),
      ...conversation,
    };
  }
  const ids = new Set(conversation.members.map((member) => member.id));
  const former = known.members.filter((member) => !ids.has(member.id));
  const current = conversation.members.map((member) => {
    const { deliveredSeq = 0, readSeq = 0 } = memberOf(known, member.id) ?? {};
    // Kabar langsung bisa mendahului data dari server.
    return {
      ...member,
      deliveredSeq: Math.max(member.deliveredSeq, deliveredSeq),
      readSeq: Math.max(member.readSeq, readSeq),
    };
  });
  return {
    ...known,
    // Pesan selama berada di luar grup tidak pernah dikirim, jadi tidak ditunggu.
    ...(known.syncedSeq !== undefined && {
      syncedSeq: Math.max(known.syncedSeq, conversation.joinedSeq),
    }),
    ...conversation,
    lastSeq: Math.max(conversation.lastSeq, known.lastSeq),
    // Namanya masih dipakai di pesan lama yang ada di perangkat ini.
    members: [...current, ...former.map((member) => ({ ...member, role: "left" as const }))],
  };
}

/** `undefined` kalau orangnya tidak ada di percakapan ini. */
export function updateMember(known: LocalConversation, user: User): LocalConversation | undefined {
  if (!known.members.some(({ id }) => id === user.id)) return undefined;
  const members = known.members.map((member) =>
    member.id === user.id ? { ...member, ...user } : member,
  );
  return { ...known, members };
}

/** `undefined` kalau tidak ada yang berubah. */
export function addReceipt(
  known: LocalConversation | undefined,
  receipt: MemberReceipt,
): LocalConversation | undefined {
  const member = known && memberOf(known, receipt.userId);
  if (!member) return undefined;
  const next = withReceipt(member, receipt);
  if (next.deliveredSeq === member.deliveredSeq && next.readSeq === member.readSeq) {
    return undefined;
  }
  return { ...known, members: known.members.map((each) => (each === member ? next : each)) };
}

/** Pesan setelah nomor ini belum dibaca. */
export const readSeqOf = (conversation: LocalConversation, ownId: string) =>
  memberOf(conversation, ownId)?.readSeq ?? conversation.lastSeq;

/**
 * Catatan perubahan grup, edit, dan hapus tidak dihitung sebagai pesan yang belum dibaca. Dari
 * panggilan, hanya yang tak terjawab.
 */
export function countsAsUnread(
  message: Pick<LocalMessage, "senderId" | "kind" | "payload">,
  ownId: string,
) {
  const { senderId, kind } = message;
  if (senderId === ownId || kind === "system" || isChangeKind(kind)) return false;
  return kind !== "call" || isMissedCall(message);
}

export const isDeleted = ({ payload }: Pick<LocalMessage, "payload">) => payload === "";

/** Isinya bisa dibaca, atau memang sudah dihapus. */
export const isOpened = ({ enc }: Pick<LocalMessage, "enc">) => enc === 0;
/** Kuncinya belum sampai di perangkat ini. */
export const isLocked = (message: Pick<LocalMessage, "enc" | "payload">) =>
  !isOpened(message) && !isDeleted(message);

/** Pesan yang isinya hilang karena `deletes`. Orang lain tidak bisa menghapusnya. */
export function erasedBy(deletes: Pick<LocalMessage, "senderId" | "targetId">[]) {
  const isAimed = (id: string | null, sender: string) =>
    deletes.some(({ senderId, targetId }) => targetId === id && senderId === sender);
  return ({ id, senderId, kind, targetId }: LocalMessage) =>
    isAimed(id, senderId) || (kind === "edit" && isAimed(targetId, senderId));
}

/** Pesan seperti yang dilihat pengguna: isinya hasil edit terakhir, atau kosong kalau dihapus. */
export function withChanges(messages: LocalMessage[], changes: LocalMessage[]): LocalMessage[] {
  // Yang belum terkirim ditulis paling akhir.
  const inOrder = changes
    .filter((change) => isChangeKind(change.kind) && change.status !== "failed" && isOpened(change))
    // Isinya dikosongkan server kalau pesan aslinya tidak boleh dilihat.
    .filter((change) => change.kind === "delete" || !isDeleted(change))
    .sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || (a.id < b.id ? -1 : 1));
  // Server tidak dipercaya soal ini, jadi pengirimnya dicocokkan lagi di sini.
  const nameOf = (id: string | null, { senderId }: LocalMessage) => `${id}:${senderId}`;
  const latest = new Map<string, LocalMessage>();
  for (const change of inOrder) {
    const target = nameOf(change.targetId, change);
    if (latest.get(target)?.kind !== "delete") latest.set(target, change);
  }
  return messages.map((message) => {
    const change = latest.get(nameOf(message.id, message));
    if (!change || isDeleted(message)) return message;
    return {
      ...message,
      enc: change.enc,
      payload: change.payload,
      isEdited: change.kind === "edit",
      isChanging: change.status !== "sent",
    };
  });
}

const photosOf = ({ avatarKey, members }: Conversation) =>
  [avatarKey, ...members.map((member) => member.avatarKey)].filter((key) => key !== null);

/** Foto profil dan foto grup yang tidak dipakai lagi setelah `known` menjadi `next`. */
export function replacedPhotos(known: Conversation | undefined, next: Conversation): string[] {
  const current = new Set(photosOf(next));
  return known ? photosOf(known).filter((key) => !current.has(key)) : [];
}

/** `undefined` kalau ada pesan sebelumnya yang belum diterima. */
export function receiveMessage(
  known: LocalConversation | undefined,
  message: Message,
): Change | undefined {
  if (known?.syncedSeq === undefined || message.seq > known.syncedSeq + 1) return undefined;
  return {
    conversation: {
      ...known,
      firstSeq: known.firstSeq ?? message.seq,
      syncedSeq: Math.max(known.syncedSeq, message.seq),
      lastSeq: Math.max(known.lastSeq, message.seq),
    },
    messages: [asSent(message)],
  };
}

export function addNewerPage(known: LocalConversation | undefined, page: MessagePage): Change {
  if (!known) throw new Error("Percakapan belum dikenal");
  const first = page.messages[0]?.seq;
  const last = page.messages.at(-1)?.seq ?? 0;
  if (known.syncedSeq !== undefined && first !== undefined && first > known.syncedSeq + 1) {
    throw new Error("Ada pesan yang terlewat");
  }
  return {
    conversation: {
      ...known,
      firstSeq: known.firstSeq ?? first,
      syncedSeq: Math.max(known.syncedSeq ?? 0, last),
      lastSeq: Math.max(known.lastSeq, last),
      hasOlder: known.syncedSeq === undefined ? page.hasMore : known.hasOlder,
    },
    messages: page.messages.map(asSent),
  };
}

/** `undefined` kalau halamannya sudah ada, contohnya sudah diambil tab lain. */
export function addOlderPage(
  known: LocalConversation | undefined,
  page: MessagePage,
): Change | undefined {
  const first = page.messages[0]?.seq ?? 0;
  if (known?.firstSeq === undefined || first >= known.firstSeq) return undefined;
  return {
    conversation: {
      ...known,
      hasOlder: page.hasMore,
      ...(first > 0 && { firstSeq: first }),
    },
    messages: page.messages.map(asSent),
  };
}

/** Pesan terakhir di daftar chat. Yang belum terkirim dipilih kalau ditulis belakangan. */
export function latestOf(sent: LocalMessage | undefined, unsent: LocalMessage | undefined) {
  if (!sent || !unsent) return sent ?? unsent;
  return unsent.createdAt >= sent.createdAt ? unsent : sent;
}

export function newestFirst(chats: Chat[]): Chat[] {
  const timeOf = (chat: Chat) => (chat.last ? Date.parse(chat.last.createdAt) : 0);
  return [...chats].sort((a, b) => timeOf(b) - timeOf(a));
}
