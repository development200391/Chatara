import type { FastifyPluginAsync } from "fastify";

/** Cukup untuk mengunggah file besar di jaringan lambat, karena dicek saat unggahan dimulai. */
export const UPLOAD_URL_SECONDS = 60 * 60;
export const DOWNLOAD_URL_SECONDS = 5 * 60;

/**
 * Tempat menyimpan isi file. Aplikasi mengunggah dan mengunduh langsung lewat alamat sementara,
 * jadi server hanya mengatur siapa yang boleh.
 */
export interface FileStorage {
  /** Hanya menerima file dengan ukuran tepat `size` byte. */
  uploadUrl(id: string, size: number): Promise<string>;
  downloadUrl(id: string): Promise<string>;
  /** `undefined` kalau filenya tidak ada. */
  sizeOf(id: string): Promise<number | undefined>;
  remove(id: string): Promise<void>;
  /** Alamat di server Chatara sendiri, kalau filenya disimpan di sini. */
  routes?: FastifyPluginAsync;
}
