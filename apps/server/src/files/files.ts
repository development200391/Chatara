import { AVATAR_MAX, type RequestUpload } from "@chatara/shared";
import { and, eq, exists, gt, isNull, lt, lte, notExists, or, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import type { Database, Transaction } from "../db/client.ts";
import { conversationMembers, conversations, files, messages, users } from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { enforceLimits } from "../rateLimit.ts";
import type { FileStorage } from "./storage.ts";

const DAY = 24 * 60 * 60;

const invalid = (message: string) => new ApiError(400, "invalid_request", message);

async function findFile(db: Database, id: string) {
  const [file] = await db
    .select({ ownerId: files.ownerId, size: files.size })
    .from(files)
    .where(eq(files.id, id));
  return file;
}

/** Alamat untuk mengunggah, atau `null` kalau filenya sudah pernah sampai dengan utuh. */
export async function requestUpload(
  { db, redis, storage }: { db: Database; redis: Redis; storage: FileStorage },
  userId: string,
  { id, size }: RequestUpload,
): Promise<string | null> {
  let file = await findFile(db, id);
  if (!file) {
    // Tanpa batas, satu akun bisa menghabiskan tempat penyimpanan.
    await enforceLimits(redis, "mengirim file", [
      { key: `uploads:${userId}`, max: 2000, windowSeconds: DAY },
      { key: `upload-bytes:${userId}`, max: 2 * 1024 ** 3, windowSeconds: DAY, cost: size },
    ]);
    await db.insert(files).values({ id, ownerId: userId, size }).onConflictDoNothing();
    file = await findFile(db, id);
  }
  if (file?.ownerId !== userId || file.size !== size) throw invalid("ID file sudah dipakai.");

  return (await storage.sizeOf(id)) === size ? null : storage.uploadUrl(id, size);
}

/**
 * Dicek sebelum pesannya disimpan, karena menghubungi penyimpanan file bisa lama. Hasilnya ukuran
 * filenya.
 */
export async function requireUploaded(
  db: Database,
  storage: FileStorage,
  userId: string,
  fileId: string,
) {
  const file = await findFile(db, fileId);
  if (file?.ownerId !== userId || (await storage.sizeOf(fileId)) !== file.size) {
    throw invalid("Filenya belum selesai diunggah.");
  }
  return file.size;
}

/** Untuk foto profil dan foto grup. */
export async function requirePhoto(
  db: Database,
  storage: FileStorage,
  userId: string,
  fileId: string,
) {
  if ((await requireUploaded(db, storage, userId, fileId)) > AVATAR_MAX) {
    throw invalid("Fotonya terlalu besar.");
  }
}

/** Satu file hanya untuk satu pesan. Yang boleh membaca pesannya, boleh mengunduh filenya. */
export async function attachFile(
  tx: Transaction,
  userId: string,
  fileId: string,
  messageId: string,
) {
  const attached = await tx
    .update(files)
    .set({ messageId })
    .where(and(eq(files.id, fileId), eq(files.ownerId, userId), isNull(files.messageId)))
    .returning({ id: files.id });
  if (attached.length === 0) throw invalid("File ini sudah dipakai di pesan lain.");
}

/** Setelah ini tidak ada yang bisa mengunduhnya lagi. Hasilnya ID filenya, kalau ada. */
export async function detachFile(tx: Transaction, messageId: string) {
  const [file] = await tx
    .update(files)
    .set({ messageId: null })
    .where(eq(files.messageId, messageId))
    .returning({ id: files.id });
  return file?.id;
}

/**
 * File di pesan hanya untuk anggota yang bisa melihat pesannya, dan foto grup hanya untuk
 * anggotanya. Foto profil boleh dilihat semua yang sudah login, sama seperti namanya.
 */
export async function requireReadable(db: Database, userId: string, fileId: string) {
  const inMessage = db
    .select({ id: messages.id })
    .from(messages)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, messages.conversationId),
        eq(conversationMembers.userId, userId),
        gt(messages.seq, conversationMembers.joinedSeq),
        or(isNull(conversationMembers.leftSeq), lte(messages.seq, conversationMembers.leftSeq)),
      ),
    )
    .where(eq(messages.id, files.messageId));
  const ofGroup = db
    .select({ id: conversations.id })
    .from(conversations)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.userId, userId),
        isNull(conversationMembers.leftSeq),
      ),
    )
    .where(eq(conversations.avatarKey, files.id));
  const [readable] = await db
    .select({ id: files.id })
    .from(files)
    .where(and(eq(files.id, fileId), or(exists(inMessage), exists(ofUser(db)), exists(ofGroup))));
  if (!readable) throw new ApiError(404, "not_found", "File tidak ditemukan.");
}

/** Yang memakai file ini sebagai foto profil. */
const ofUser = (db: Database) =>
  db.select({ id: users.id }).from(users).where(eq(users.avatarKey, files.id));

/** Tidak dipakai di pesan, foto profil, atau foto grup mana pun. */
function isUnused(db: Database) {
  const ofGroup = db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.avatarKey, files.id));
  return and(isNull(files.messageId), notExists(ofUser(db)), notExists(ofGroup));
}

export async function removeIfUnused(db: Database, storage: FileStorage, id: string) {
  // Catatannya baru hilang kalau isinya berhasil dihapus, supaya bisa dicoba lagi nanti.
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(files)
      .where(and(eq(files.id, id), isUnused(db)))
      .returning({ id: files.id });
    if (removed.length > 0) await storage.remove(id);
  });
}

/** Menghapus file yang tidak jadi dikirim, foto yang sudah diganti, dan file tanpa pesan. */
export async function removeUnusedFiles(db: Database, storage: FileStorage) {
  const isOld = lt(files.createdAt, sql`now() - interval '7 days'`);
  const unused = await db
    .select({ id: files.id })
    .from(files)
    .where(and(isUnused(db), isOld))
    .limit(1000);
  for (const { id } of unused) await removeIfUnused(db, storage, id);
}
