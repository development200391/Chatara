import { z } from "zod";
import { clientIdSchema } from "./id.ts";

/** Batas ukuran satu file, dalam byte. */
export const FILE_MAX = 100 * 1024 * 1024;

/** Ukuran potongan dan tambahannya setelah dikunci, sama dengan di `packages/crypto`. */
const CHUNK = 64 * 1024;
const TAG = 16;
/** Ukuran file setelah dikunci. */
export const sealedSize = (size: number) => size + Math.max(1, Math.ceil(size / CHUNK)) * TAG;

/** Foto profil dan foto grup diunduh sendiri oleh semua yang melihatnya, jadi harus kecil. */
export const AVATAR_MAX = 1024 * 1024;

export const requestUploadSchema = z.object({
  /** Dibuat di perangkat, supaya permintaan yang diulang memakai tempat yang sama. */
  id: clientIdSchema,
  /** Setelah dikunci. Foto profil dan foto grup tidak dikunci. */
  size: z.number().int().min(1).max(sealedSize(FILE_MAX)),
});

/**
 * Alamat sementara untuk mengunggah (PUT) atau mengunduh (GET) langsung ke penyimpanan file.
 * Bisa tanpa nama server, kalau filenya disimpan di server Chatara sendiri.
 */
const urlSchema = z.string();

/** `null` berarti filenya sudah sampai, jadi tidak perlu diunggah lagi. */
export const uploadSchema = z.object({ url: urlSchema.nullable() });
export const downloadSchema = z.object({ url: urlSchema });

export type RequestUpload = z.infer<typeof requestUploadSchema>;
export type Upload = z.infer<typeof uploadSchema>;
export type Download = z.infer<typeof downloadSchema>;
