import type { RequestUpload } from "@chatara/shared";
import { and, eq, gt, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import type { Database, Transaction } from "../db/client.ts";
import { conversationMembers, files, messages } from "../db/schema.ts";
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

/** Dicek sebelum pesannya disimpan, karena menghubungi penyimpanan file bisa lama. */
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

/** Hanya untuk anggota yang bisa melihat pesannya. */
export async function requireReadable(db: Database, userId: string, fileId: string) {
  const [readable] = await db
    .select({ id: files.id })
    .from(files)
    .innerJoin(messages, eq(messages.id, files.messageId))
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, messages.conversationId),
        eq(conversationMembers.userId, userId),
        gt(messages.seq, conversationMembers.joinedSeq),
        or(isNull(conversationMembers.leftSeq), lte(messages.seq, conversationMembers.leftSeq)),
      ),
    )
    .where(eq(files.id, fileId));
  if (!readable) throw new ApiError(404, "not_found", "File tidak ditemukan.");
}

/** Menghapus file yang tidak jadi dikirim, atau yang pesannya sudah tidak ada. */
export async function removeUnusedFiles(db: Database, storage: FileStorage) {
  const unused = and(isNull(files.messageId), lt(files.createdAt, sql`now() - interval '7 days'`));
  for (const { id } of await db.select({ id: files.id }).from(files).where(unused).limit(1000)) {
    // Catatannya baru hilang kalau isinya berhasil dihapus, supaya bisa dicoba lagi nanti.
    await db.transaction(async (tx) => {
      const removed = await tx
        .delete(files)
        .where(and(eq(files.id, id), unused))
        .returning({ id: files.id });
      if (removed.length > 0) await storage.remove(id);
    });
  }
}
