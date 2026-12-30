import { type FileKind, idSchema } from "@chatara/shared";
import { z } from "zod";
import type { LocalMessage } from "./store.ts";

const pixelsSchema = z.number().int().positive().max(100_000);

/** Isi pesan berupa file. Datang dari pengguna lain, jadi diperiksa sebelum ditampilkan. */
const photoSchema = z.object({
  id: idSchema,
  size: z.number().int().positive(),
  // Hanya gambar yang aman dibuka browser. SVG tidak termasuk, karena bisa berisi skrip.
  mime: z.enum(["image/jpeg", "image/png", "image/webp", "image/gif"]),
  width: pixelsSchema,
  height: pixelsSchema,
  /** JPEG kecil dalam base64, ditampilkan selama fotonya belum diunduh. */
  preview: z.base64(),
});

const payloadSchema = z.object({ file: photoSchema });

export type Photo = z.infer<typeof photoSchema>;

export const packFile = (file: Photo) => JSON.stringify({ file });

/** `undefined` kalau bukan foto, atau isinya tidak dikenali. */
export function unpackPhoto({ kind, payload }: Pick<LocalMessage, "kind" | "payload">) {
  if (kind !== ("image" satisfies FileKind)) return undefined;
  try {
    return payloadSchema.parse(JSON.parse(payload)).file;
  } catch {
    return undefined;
  }
}

/** Paling banyak dikirim sekaligus. */
export const PHOTO_BATCH_MAX = 10;
/** Sisi terpanjang foto yang dikirim, dan gambar kecilnya, dalam piksel. */
export const PHOTO_SIDE = 1600;
export const PREVIEW_SIDE = 160;

interface Size {
  width: number;
  height: number;
}

/** Dikecilkan sampai sisi terpanjangnya `side`. Yang sudah kecil dibiarkan. */
export function fitInside({ width, height }: Size, side: number): Size {
  const scale = Math.min(1, side / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Ukuran foto di dalam chat. Foto yang sangat panjang dipotong pinggirnya. */
export function photoBox({ width, height }: Size): Size {
  const ratio = Math.min(2, Math.max(0.5, width / height));
  const boxWidth = Math.min(280, 340 * ratio);
  return { width: Math.round(boxWidth), height: Math.round(boxWidth / ratio) };
}

export const previewUrl = ({ preview }: Photo) => `data:image/jpeg;base64,${preview}`;
