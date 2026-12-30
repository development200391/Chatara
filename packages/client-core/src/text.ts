import { z } from "zod";

/** Batas panjang satu pesan teks, dalam karakter. */
export const TEXT_MAX = 4000;

const textPayloadSchema = z.object({ text: z.string() });

/** Mengemas teks menjadi isi pesan. Server menyimpannya tanpa membacanya. */
export const packText = (text: string) => JSON.stringify({ text });

/** `undefined` kalau isinya tidak dikenali, contohnya dari aplikasi versi baru. */
export function unpackText(payload: string): string | undefined {
  try {
    return textPayloadSchema.parse(JSON.parse(payload)).text;
  } catch {
    return undefined;
  }
}
