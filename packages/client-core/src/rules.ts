import {
  type Conversation,
  isChangeKind,
  type Member,
  type MemberReceipt,
  type Message,
  type MessagePage,
  type Person,
} from "@chatara/shared";
import { isMissedCall } from "./callRecord.ts";
import { groupEventOf } from "./group.ts";
import { memberOf, withReceipt } from "./receipts.ts";
import type { Chat, LocalConversation, LocalMessage } from "./store.ts";

// Aturan sinkron yang sama untuk IndexedDB dan SQLite. Isinya hanya perhitungan,
// jadi penyimpanannya tinggal menjalankan hasilnya di dalam satu transaksi.

/** Harus disimpan utuh atau tidak sama sekali. */
export interface Change {
  conversation: LocalConversation;
  messages: LocalMessage[];
}

const idsOf = (members: Member[]) => members.map(({ id }) => id);
/** Tanpa yang sudah keluar, karena mereka tidak terlihat di daftar anggota. */
const currentIdsOf = (members: Member[]) => idsOf(members.filter(({ role }) => role !== "left"));

/** Siapa yang diakui, menurut yang sudah bisa dibaca pengguna. */
const trustOf = ({ members, announcedIds, leftSeqs = {} }: LocalConversation) => ({
  announcedIds: announcedIds ?? currentIdsOf(members),
  leftSeqs,
});

/** Menjadi orang asing lagi, sampai masuknya tercatat atau disetujui pengguna. */
function forget(known: LocalConversation, ids: string[]) {
  const { announcedIds, leftSeqs } = trustOf(known);
  const others = Object.entries(leftSeqs).filter(([id]) => !ids.includes(id));
  return {
    ...known,
    announcedIds: announcedIds.filter((id) => !ids.includes(id)),
    leftSeqs: Object.fromEntries(others),
  };
}

function announce(known: LocalConversation, ids: string[]) {
  const others = forget(known, ids);
  return { ...others, announcedIds: [...others.announcedIds, ...new Set(ids)] };
}

/**
 * Menerapkan satu pesan yang baru saja tersimpan di chat. Hanya dari catatan grup di sinilah masuk
 * dan keluarnya seseorang dianggap diketahui pengguna, bukan dari daftar kiriman server.
 */
function withMessage(known: LocalConversation, message: LocalMessage): LocalConversation {
  const { kind, senderId, seq = 0 } = message;
  const { announcedIds, leftSeqs } = trustOf(known);
  if (kind !== "system") {
    // Yang menulis setelah keluar pasti pernah masuk lagi, tetapi tidak tercatat. Kalau masih ada
    // di `announcedIds`, catatan keluarnya yang belum sampai.
    const isBack = !announcedIds.includes(senderId) && seq > (leftSeqs[senderId] ?? seq);
    return isBack ? forget(known, [senderId]) : known;
  }
  const event = isOpened(message) ? groupEventOf(message) : undefined;
  if (event?.type === "added") return announce(known, event.userIds);
  if (event?.type !== "removed" && event?.type !== "left") return known;
  const goneId = event.type === "left" ? senderId : event.userId;
  // Tidak mengesahkan pesan dari orang yang masuknya tidak pernah tercatat.
  if (!announcedIds.includes(goneId)) return known;
  const others = forget(known, [goneId]);
  return { ...others, leftSeqs: { ...others.leftSeqs, [goneId]: seq } };
}

/** Hanya yang benar-benar perlu disimpan. `existing` adalah pesan yang ID-nya sudah ada. */
function pickNew(
  { id }: LocalConversation,
  messages: Message[],
  existing: LocalMessage[],
): LocalMessage[] {
  const known = new Map(existing.map((message) => [message.id, message]));
  return messages.flatMap((message) => {
    if (message.conversationId !== id) return [];
    const next = mergeMessage(known.get(message.id), { ...message, status: "sent" });
    if (!next) return [];
    known.set(next.id, next);
    return [next];
  });
}

const isAscending = (messages: Message[]) =>
  messages.every(({ seq }, index) => seq > (messages[index - 1]?.seq ?? 0));

/**
 * Chat berdua selalu dengan satu orang lain. Selain itu, berarti server sedang menyelipkan orang
 * yang tidak akan terlihat di layar. Kalau `known` diisi, orangnya juga harus sama.
 */
export function isPlausible(
  { type, members }: Conversation,
  ownId: string,
  known?: LocalConversation,
): boolean {
  if (known && known.type !== type) return false;
  if (type === "group") return true;
  const ids = new Set(idsOf(members));
  const isSamePair = known?.members.every(({ id }) => ids.has(id)) ?? true;
  return members.length === 2 && ids.size === 2 && ids.has(ownId) && isSamePair;
}

/** Datanya lebih lama daripada pesan yang sudah tersimpan. */
export const isOutdated = (known: LocalConversation | undefined, { lastSeq }: Conversation) =>
  lastSeq < (known?.syncedSeq ?? 0);

/**
 * Daftar anggota yang baru hanya bisa mengurangi siapa yang diakui. Yang hilang dianggap sudah
 * keluar, walau catatannya belum sampai. Kalau ia ada lagi, masuknya juga harus tercatat.
 */
function trustAfter(known: LocalConversation, { members, lastSeq }: Conversation) {
  const formerIds = Object.keys(trustOf(known).leftSeqs);
  const currentIds = currentIdsOf(members);
  const { announcedIds, leftSeqs } = forget(
    known,
    currentIds.filter((id) => formerIds.includes(id)),
  );
  const missing = announcedIds.filter((id) => !currentIds.includes(id));
  // Diganti nomor yang tepat kalau catatan keluarnya sampai.
  const until = Object.fromEntries(missing.map((id) => [id, lastSeq]));
  return { announcedIds, leftSeqs: { ...until, ...leftSeqs } };
}

/** Data dari server tidak bisa mengganti lawan bicara di chat berdua. */
export function mergeConversation(
  known: LocalConversation | undefined,
  conversation: Conversation,
): LocalConversation {
  if (!known) {
    const { members, lastSeq } = conversation;
    const former = members.filter(({ role }) => role === "left");
    return {
      hasOlder: false,
      ...(lastSeq === 0 && { syncedSeq: 0 }),
      ...conversation,
      announcedIds: currentIdsOf(members),
      leftSeqs: Object.fromEntries(former.map(({ id }) => [id, lastSeq])),
    };
  }

  if (isOutdated(known, conversation)) return known;

  const current = conversation.members.map((member): Member => {
    const { deliveredSeq = 0, readSeq = 0 } = memberOf(known, member.id) ?? {};
    return {
      ...member,
      // Kabar langsung bisa mendahului data dari server.
      deliveredSeq: Math.max(member.deliveredSeq, deliveredSeq),
      readSeq: Math.max(member.readSeq, readSeq),
    };
  });
  // Namanya masih dipakai di pesan lama yang ada di perangkat ini.
  const former = known.members
    .filter(({ id }) => !memberOf({ members: current }, id))
    .map((member): Member => ({ ...member, role: "left" }));
  const members =
    known.type === "direct"
      ? known.members.map((member) => memberOf({ members: current }, member.id) ?? member)
      : [...current, ...former];
  return {
    ...known,
    // Pesan selama berada di luar grup tidak pernah dikirim, jadi tidak ditunggu.
    ...(known.syncedSeq !== undefined && {
      syncedSeq: Math.max(known.syncedSeq, conversation.joinedSeq),
    }),
    ...conversation,
    type: known.type,
    lastSeq: Math.max(conversation.lastSeq, known.lastSeq),
    members,
    ...trustAfter(known, conversation),
  };
}

/** Data terbaru dari server, bersama catatan perubahan grup yang datang bersamanya. */
export function updateConversation(
  known: LocalConversation | undefined,
  conversation: Conversation,
  notes: Message[] = [],
  existing: LocalMessage[] = [],
): Change {
  let change: Change = { conversation: mergeConversation(known, conversation), messages: [] };
  for (const note of notes) {
    const isNote =
      note.kind === "system" && isOpened(note) && note.conversationId === conversation.id;
    const next = isNote ? receiveMessage(change.conversation, note, existing) : undefined;
    // Sisanya diambil lewat sinkron.
    if (!next) break;
    change = { ...next, messages: [...change.messages, ...next.messages] };
  }
  return change;
}

/**
 * Yang ada di grup tanpa catatan di chat, termasuk yang setelah itu hilang lagi. Dari server yang
 * jujur, ini hanya terjadi kalau masuknya saat pengguna di luar grup.
 */
export function unannouncedIn(conversation: LocalConversation): string[] {
  if (conversation.type === "direct") return [];
  const { announcedIds, leftSeqs } = trustOf(conversation);
  return idsOf(conversation.members).filter(
    (id) => !announcedIds.includes(id) && leftSeqs[id] === undefined,
  );
}

/** Yang boleh membaca pesan baru. */
export function recipientsOf(conversation: LocalConversation): string[] {
  const { leftSeqs } = trustOf(conversation);
  const strangers = unannouncedIn(conversation);
  return currentIdsOf(conversation.members).filter(
    (id) => leftSeqs[id] === undefined && !strangers.includes(id),
  );
}

/** Pesan baru ditahan selama ada yang belum diakui dan masih bisa membacanya. */
export function isHeld(conversation: LocalConversation): boolean {
  const strangers = unannouncedIn(conversation);
  return currentIdsOf(conversation.members).some((id) => strangers.includes(id));
}

export function acceptMembers(known: LocalConversation, ids: string[]): LocalConversation {
  const currentIds = currentIdsOf(known.members);
  const next = announce(
    known,
    ids.filter((id) => currentIds.includes(id)),
  );
  // Dari yang sudah pergi, yang diakui hanya pesan yang sudah ada.
  const former = ids.filter((id) => !currentIds.includes(id));
  const until = known.syncedSeq ?? 0;
  const leftSeqs = { ...Object.fromEntries(former.map((id) => [id, until])), ...next.leftSeqs };
  return { ...next, leftSeqs };
}

/** Belum dibuat server. Kalau sudah, minimal ada satu pesan: catatan siapa yang membuatnya. */
const isDraft = ({ type, lastSeq }: Conversation) => type === "group" && lastSeq === 0;

/**
 * Mencatat grup pilihan pengguna, sebelum server diminta membuatnya. Yang tidak dipilih jadi
 * muncul sebagai orang asing. Selama belum dibuat, pilihannya masih boleh diganti.
 */
export const startGroup = (
  known: LocalConversation | undefined,
  group: Conversation,
): LocalConversation => (known && !isDraft(known) ? known : mergeConversation(undefined, group));

/**
 * Pengirimnya hanya kata server, jadi dicocokkan dengan yang diketahui pengguna. Daftar anggota di
 * grup tidak dipakai, karena server bisa memasang dan mencabut orang dalam sekejap.
 */
export function isFromMember(
  conversation: LocalConversation,
  { conversationId, senderId, seq }: Pick<LocalMessage, "conversationId" | "senderId" | "seq">,
): boolean {
  if (conversation.id !== conversationId) return false;
  if (conversation.type === "direct") return memberOf(conversation, senderId) !== undefined;
  const { announcedIds, leftSeqs } = trustOf(conversation);
  const leftSeq = leftSeqs[senderId];
  if (leftSeq === undefined) return announcedIds.includes(senderId);
  return seq !== undefined && seq <= leftSeq;
}

/** `undefined` kalau orangnya tidak ada di percakapan ini. */
export function updateMember(
  known: LocalConversation,
  user: Person,
): LocalConversation | undefined {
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

/**
 * Yang harus disimpan saat `received` datang. `undefined` kalau tidak ada. Pesan yang sudah ada
 * tidak pernah diganti, supaya server tidak bisa mengosongkan, menukar, atau memindahkannya.
 */
export function mergeMessage(
  known: LocalMessage | undefined,
  received: LocalMessage,
): LocalMessage | undefined {
  if (!known) return received;
  const { seq, createdAt, senderId, conversationId } = received;
  const isSame = known.senderId === senderId && known.conversationId === conversationId;
  if (known.status === "sent" || seq === undefined || !isSame) return undefined;
  // Pesan sendiri, yang sekarang sudah diterima server.
  return { ...known, seq, createdAt, status: "sent" };
}

/** Catatan grup ditulis server atas nama seseorang, jadi orang itu pun tidak bisa mengubahnya. */
const isFixed = ({ kind }: Pick<LocalMessage, "kind">) => kind === "system";

/** Pesan yang isinya hilang karena `deletes`. Orang lain tidak bisa menghapusnya. */
export function erasedBy(deletes: Pick<LocalMessage, "senderId" | "targetId">[]) {
  const isAimed = (id: string | null, sender: string) =>
    deletes.some(({ senderId, targetId }) => targetId === id && senderId === sender);
  return ({ id, senderId, kind, targetId }: LocalMessage) =>
    !isFixed({ kind }) &&
    (isAimed(id, senderId) || (kind === "edit" && isAimed(targetId, senderId)));
}

/** Pesan seperti yang dilihat pengguna: isinya hasil edit terakhir, atau kosong kalau dihapus. */
export function withChanges(messages: LocalMessage[], changes: LocalMessage[]): LocalMessage[] {
  // Diurutkan dari ID-nya, yang dibuat dan dikunci pengirimnya. Urutan dari server bisa diubah
  // untuk menghidupkan lagi hasil edit yang lama.
  const inOrder = changes
    .filter((change) => isChangeKind(change.kind) && change.status !== "failed" && isOpened(change))
    // Isinya dikosongkan server kalau pesan aslinya tidak boleh dilihat.
    .filter((change) => change.kind === "delete" || !isDeleted(change))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  // Server tidak dipercaya soal ini, jadi pengirimnya dicocokkan lagi di sini.
  const nameOf = (id: string | null, { senderId }: LocalMessage) => `${id}:${senderId}`;
  const latest = new Map<string, LocalMessage>();
  for (const change of inOrder) {
    const target = nameOf(change.targetId, change);
    if (latest.get(target)?.kind !== "delete") latest.set(target, change);
  }
  return messages.map((message) => {
    if (isFixed(message)) return message;
    const change = latest.get(nameOf(message.id, message));
    if (isDeleted(message)) {
      return change?.kind === "delete" ? message : { ...message, isMissing: true };
    }
    if (!change) return message;
    return {
      ...message,
      enc: change.enc,
      payload: change.payload,
      isEdited: change.kind === "edit",
      editId: change.id,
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

/**
 * `undefined` kalau ada pesan sebelumnya yang belum diterima. Nomor yang sudah lewat tidak disimpan
 * lagi, supaya server tidak bisa menyisipkan pesan di antara yang sudah dibaca.
 */
export function receiveMessage(
  known: LocalConversation | undefined,
  message: Message,
  existing: LocalMessage[] = [],
): Change | undefined {
  if (known?.syncedSeq === undefined || message.seq > known.syncedSeq + 1) return undefined;
  if (message.seq <= known.syncedSeq) return { conversation: known, messages: [] };
  const messages = pickNew(known, [message], existing);
  return {
    conversation: {
      ...messages.reduce(withMessage, known),
      firstSeq: known.firstSeq ?? message.seq,
      syncedSeq: message.seq,
      lastSeq: Math.max(known.lastSeq, message.seq),
    },
    messages,
  };
}

export function addNewerPage(
  known: LocalConversation | undefined,
  page: MessagePage,
  existing: LocalMessage[] = [],
): Change {
  if (!known) throw new Error("Percakapan belum dikenal");
  if (!isAscending(page.messages)) throw new Error("Urutan pesannya salah");
  const first = page.messages[0]?.seq;
  if (known.syncedSeq !== undefined && first !== undefined && first > known.syncedSeq + 1) {
    throw new Error("Ada pesan yang terlewat");
  }
  const newer = page.messages.filter(({ seq }) => seq > (known.syncedSeq ?? 0));
  const messages = pickNew(known, newer, existing);
  const syncedSeq = Math.max(known.syncedSeq ?? 0, newer.at(-1)?.seq ?? 0);
  const next = messages.reduce(withMessage, known);
  const isFirst = known.syncedSeq === undefined;
  // Halaman pertama selalu yang terbaru. Setelah semuanya didapat, yang sudah keluar tidak mungkin
  // mengirim lagi, berapa pun nomor terakhir yang dikatakan server.
  const isComplete = isFirst || !page.hasMore;
  const leftSeqs = Object.entries(trustOf(next).leftSeqs).map(([id, seq]) => [
    id,
    Math.min(seq, syncedSeq),
  ]);
  return {
    conversation: {
      ...next,
      ...(isComplete && { leftSeqs: Object.fromEntries(leftSeqs) }),
      firstSeq: known.firstSeq ?? first,
      syncedSeq,
      lastSeq: Math.max(known.lastSeq, syncedSeq),
      hasOlder: isFirst ? page.hasMore : known.hasOlder,
    },
    messages,
  };
}

/** `undefined` kalau halamannya sudah ada, contohnya sudah diambil tab lain. */
export function addOlderPage(
  known: LocalConversation | undefined,
  page: MessagePage,
  existing: LocalMessage[] = [],
): Change | undefined {
  const { firstSeq } = known ?? {};
  const first = page.messages[0]?.seq ?? 0;
  if (!known || firstSeq === undefined || first >= firstSeq) return undefined;
  if (!isAscending(page.messages)) throw new Error("Urutan pesannya salah");
  const older = page.messages.filter(({ seq }) => seq < firstSeq);
  return {
    conversation: {
      ...known,
      hasOlder: page.hasMore,
      ...(first > 0 && { firstSeq: first }),
    },
    // Catatan grup yang lama tidak mengubah siapa anggotanya sekarang.
    messages: pickNew(known, older, existing),
  };
}

/** Pesan terakhir di daftar chat. Yang belum terkirim dipilih kalau ditulis belakangan. */
export function latestOf(sent: LocalMessage | undefined, unsent: LocalMessage | undefined) {
  if (!sent || !unsent) return sent ?? unsent;
  return unsent.createdAt >= sent.createdAt ? unsent : sent;
}

/** Isi daftar chat, yang terbaru di atas. */
export function arrangeChats(chats: Chat[]): Chat[] {
  const timeOf = (chat: Chat) => (chat.last ? Date.parse(chat.last.createdAt) : 0);
  return chats
    .filter(({ conversation }) => !isDraft(conversation))
    .sort((a, b) => timeOf(b) - timeOf(a));
}
