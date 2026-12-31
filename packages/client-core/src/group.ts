import {
  formatPhone,
  type GroupEvent,
  groupEventSchema,
  type Member,
  type Person,
  type User,
} from "@chatara/shared";
import type { LocalConversation, LocalMessage } from "./store.ts";

// Dibuat sekali. `localeCompare` membuatnya lagi di setiap perbandingan, dan di HP itu lambat.
export const { compare: compareNames } = new Intl.Collator("id");

/** Akunnya belum dihapus. */
export const hasAccount = <Someone extends Person>(person: Someone): person is Someone & User =>
  person.phone !== null;

/** Nomornya untuk ditampilkan. Kosong kalau akunnya sudah dihapus. */
export const phoneOf = ({ phone }: Person) => (phone === null ? undefined : formatPhone(phone));

export const nameOf = (person: Person) => person.name ?? phoneOf(person) ?? "Akun dihapus";

/** Peran diri sendiri. `left` berarti sudah tidak bisa mengirim pesan di sana. */
export const roleOf = ({ members }: LocalConversation, ownId: string) =>
  members.find((member) => member.id === ownId)?.role;

/** Yang masih di grup: admin dulu, lalu menurut abjad. */
export const currentMembers = ({ members }: LocalConversation): Member[] =>
  members
    .filter((member) => member.role !== "left")
    .sort((a, b) => a.role.localeCompare(b.role) || compareNames(nameOf(a), nameOf(b)));

/** Nama pengirim di dalam grup, juga yang sudah keluar. */
export function senderNameOf({ members }: LocalConversation, senderId: string) {
  const sender = members.find((member) => member.id === senderId);
  return sender ? nameOf(sender) : "Mantan anggota";
}

/** Semuanya disebut, supaya tidak ada yang masuk tanpa terlihat. */
function listNames(names: string[]) {
  if (names.length < 3) return names.join(" dan ");
  return `${names.slice(0, -1).join(", ")}, dan ${names.at(-1)}`;
}

/** Isi pesan `system`. */
export function groupEventOf({
  kind,
  payload,
}: Pick<LocalMessage, "kind" | "payload">): GroupEvent | undefined {
  if (kind !== "system") return undefined;
  try {
    return groupEventSchema.parse(JSON.parse(payload));
  } catch {
    return undefined;
  }
}

/** Kalimat untuk pesan `system`, contoh "Sari menambahkan Budi". */
export function describeEvent(
  message: LocalMessage,
  conversation: LocalConversation,
  ownId: string,
): string {
  const event = groupEventOf(message);
  const { senderId } = message;
  const nameFor = (id: string) => (id === ownId ? "kamu" : senderNameOf(conversation, id));
  const actor = senderId === ownId ? "Kamu" : senderNameOf(conversation, senderId);

  switch (event?.type) {
    case "created":
      return `${actor} membuat grup "${event.title}"`;
    case "renamed":
      return `${actor} mengganti judul menjadi "${event.title}"`;
    case "photo":
      return `${actor} ${event.isRemoved ? "menghapus" : "mengganti"} foto grup`;
    case "added":
      return `${actor} menambahkan ${listNames(event.userIds.map(nameFor))}`;
    case "removed":
      return `${actor} mengeluarkan ${nameFor(event.userId)}`;
    case "left":
      return `${actor} keluar`;
    case "role":
      return event.role === "admin"
        ? `${actor} menjadikan ${nameFor(event.userId)} admin`
        : `${actor} mencabut peran admin ${nameFor(event.userId)}`;
    default:
      return "Grup ini diperbarui";
  }
}
