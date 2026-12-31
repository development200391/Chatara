import { type FileSecret, toBase64 } from "@chatara/crypto";
import { type FileKind, idSchema } from "@chatara/shared";
import { z } from "zod";
import type { LocalMessage } from "./store.ts";

const NAME_MAX = 120;
const pixelsSchema = z.number().int().positive().max(100_000);

// Isi pesan berupa file. Datang dari pengguna lain, jadi diperiksa sebelum ditampilkan.
const bytes32Schema = z.string().regex(/^[A-Za-z0-9+/]{43}$/);
const baseSchema = z.object({
  /** Sama dengan ID pesannya, jadi satu pesan tidak bisa menunjuk file milik pesan lain. */
  id: idSchema,
  /** Sebelum dikunci. */
  size: z.number().int().positive(),
  secret: z.object({
    key: bytes32Schema,
    /** Sidik jari isi yang terkunci. Kosong selama filenya belum sampai di server. */
    digest: bytes32Schema.or(z.literal("")),
  }),
});

const pictureSchema = baseSchema.extend({
  width: pixelsSchema,
  height: pixelsSchema,
  /** JPEG kecil dalam base64, ditampilkan selama filenya belum diunduh. */
  preview: z.base64(),
});

/** Dalam detik. `0` kalau tidak diketahui. */
const durationSchema = z
  .number()
  .nonnegative()
  .max(24 * 60 * 60);

const photoSchema = pictureSchema.extend({
  kind: z.literal("image"),
  // Hanya gambar yang aman dibuka browser. SVG tidak termasuk, karena bisa berisi skrip.
  mime: z.enum(["image/jpeg", "image/png", "image/webp", "image/gif"]),
});

const videoSchema = pictureSchema.extend({
  kind: z.literal("video"),
  mime: z.enum(["video/mp4", "video/quicktime", "video/webm"]),
  duration: durationSchema,
});

const voiceSchema = baseSchema.extend({
  kind: z.literal("voice"),
  mime: z.enum(["audio/mp4", "audio/webm"]),
  duration: durationSchema,
});

const documentSchema = baseSchema.extend({
  kind: z.literal("file"),
  name: z.string().transform(cleanFileName),
});

const attachmentSchema = z.discriminatedUnion("kind", [
  photoSchema,
  videoSchema,
  voiceSchema,
  documentSchema,
]);

export type Photo = z.infer<typeof photoSchema>;
export type Video = z.infer<typeof videoSchema>;
export type Voice = z.infer<typeof voiceSchema>;
/** Bukan `Document`, karena nama itu milik browser. */
export type DocumentFile = z.infer<typeof documentSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
type WithoutSecret<Each> = Each extends unknown ? Omit<Each, "secret"> : never;
/** Belum dikirim, jadi belum punya kunci. */
export type NewAttachment = WithoutSecret<Attachment>;

/** Kunci acak untuk satu file. */
export const createFileSecret = (): FileSecret => ({
  key: toBase64(crypto.getRandomValues(new Uint8Array(32))),
  digest: "",
});

/**
 * Nama dari pengguna lain dipakai saat menyimpan file. Tanda pemisah folder dibuang, begitu juga
 * tanda pembalik arah tulisan, yang bisa membuat "gpj.exe" tampil sebagai "exe.jpg".
 */
export function cleanFileName(name: string): string {
  const clean = name
    .normalize("NFC")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: justru karakter ini yang dibuang
    .replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  // Dihitung per karakter, supaya emoji tidak terbelah.
  const letters = [...clean];
  if (letters.length <= NAME_MAX) return clean || "file";
  // Akhirannya menentukan aplikasi pembukanya, jadi yang dipotong bagian tengah.
  return [...letters.slice(0, NAME_MAX - 20), "…", ...letters.slice(-19)].join("");
}

export const packFile = ({ kind: _, id: __, ...file }: Attachment) => JSON.stringify({ file });

/** `undefined` kalau pesannya bukan file, atau isinya tidak dikenali. */
export function unpackFile({
  id,
  kind,
  payload,
}: Pick<LocalMessage, "id" | "kind" | "payload">): Attachment | undefined {
  try {
    return attachmentSchema.parse({ ...JSON.parse(payload).file, kind, id });
  } catch {
    return undefined;
  }
}

const inOrder: FileKind[] = ["image", "voice"];
/** Foto dan pesan suara sampai sesuai urutan. Video dan file bisa besar, jadi boleh menyusul. */
export const keepsOrder = ({ kind }: Attachment) => inOrder.includes(kind);

/** Paling banyak dikirim sekaligus. */
export const BATCH_MAX = 10;
/** Sisi terpanjang foto yang dikirim, dan gambar kecilnya, dalam piksel. */
export const PHOTO_SIDE = 1600;
export const PREVIEW_SIDE = 160;
/** Sisi foto profil dan foto grup, yang selalu persegi. */
export const AVATAR_SIDE = 512;
/** Pesan suara terpanjang, dalam detik. */
export const VOICE_MAX = 15 * 60;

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

/** Ukuran foto dan video di dalam chat. Yang sangat panjang dipotong pinggirnya. */
export function pictureBox({ width, height }: Size): Size {
  const ratio = Math.min(2, Math.max(0.5, width / height));
  const boxWidth = Math.min(280, 340 * ratio);
  return { width: Math.round(boxWidth), height: Math.round(boxWidth / ratio) };
}

export const previewUrl = ({ preview }: Pick<Photo, "preview">) =>
  `data:image/jpeg;base64,${preview}`;

const decimal = new Intl.NumberFormat("id", { maximumFractionDigits: 1 });

/** Contoh: "8,2 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kilobytes = Math.round(bytes / 1024);
  if (kilobytes < 1024) return `${kilobytes} KB`;
  return `${decimal.format(bytes / 1024 ** 2)} MB`;
}

/** Contoh: "1:05", atau "1:02:05" kalau lebih dari satu jam. */
export function formatDuration(seconds: number): string {
  const total = Math.floor(seconds);
  const [hours, minutes, rest] = [
    Math.floor(total / 3600),
    Math.floor(total / 60) % 60,
    total % 60,
  ];
  const tail = String(rest).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
}
