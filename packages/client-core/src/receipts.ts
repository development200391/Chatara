import type { Member, Receipt } from "@chatara/shared";
import type { LocalConversation, LocalMessage } from "./store.ts";

/** `delivered` dan `read` berarti sudah sampai ke, atau dibaca, semua anggota lain. */
export type Progress = LocalMessage["status"] | "delivered" | "read";

/** Untuk pesan sendiri. Di grup, yang dihitung hanya yang masih menjadi anggota. */
export function progressOf(
  { status, seq, isChanging }: LocalMessage,
  { members }: LocalConversation,
  ownId: string,
): Progress {
  if (status !== "sent" || seq === undefined) return status;
  if (isChanging) return "pending";
  const others = members.filter(({ id, role }) => id !== ownId && role !== "left");
  if (others.length === 0) return "sent";
  if (others.every(({ readSeq }) => readSeq >= seq)) return "read";
  return others.every(({ deliveredSeq }) => deliveredSeq >= seq) ? "delivered" : "sent";
}

/** Dibacakan pembaca layar, dan tampil saat kursor diarahkan ke centangnya. */
export const progressLabels: Record<Progress, string> = {
  uploading: "Sedang diunggah",
  pending: "Menunggu",
  failed: "Gagal terkirim",
  sent: "Terkirim",
  delivered: "Sampai",
  read: "Dibaca",
};

/** Dua berarti sudah sampai ke semua. Warnanya baru berubah setelah dibaca semua. */
export const tickMarks: Partial<Record<Progress, string>> = {
  sent: "✓",
  delivered: "✓✓",
  read: "✓✓",
};

export const memberOf = <Each extends Member>({ members }: { members: Each[] }, userId: string) =>
  members.find((member) => member.id === userId);

/** Nomornya hanya bisa naik, karena kabar yang lama bisa datang belakangan. */
export function withReceipt<Known extends Pick<Member, "deliveredSeq" | "readSeq">>(
  known: Known,
  { type, seq }: Pick<Receipt, "type" | "seq">,
): Known {
  return {
    ...known,
    deliveredSeq: Math.max(known.deliveredSeq, seq),
    readSeq: type === "read" ? Math.max(known.readSeq, seq) : known.readSeq,
  };
}
