import { z } from "zod";

/** Format internasional tanpa spasi, contoh +6281234567890. */
export const phoneSchema = z.e164();

/**
 * Mengubah nomor yang diketik pengguna ke format internasional.
 * Tanpa kode negara, nomornya dianggap Indonesia. `undefined` kalau bukan nomor HP.
 */
export function normalizePhone(input: string): string | undefined {
  const digits = input
    .replace(/[\s().-]/g, "")
    .replace(/^00/, "+")
    .replace(/^(\+?62)?0?(?=8)/, "+62");
  return phoneSchema.safeParse(digits).data;
}

/** Untuk ditampilkan, contoh +62 812-3456-7890. Nomor luar Indonesia ditampilkan apa adanya. */
export function formatPhone(phone: string): string {
  return phone.replace(/^\+62(\d{3})(\d{3,4})(\d+)$/, "+62 $1-$2-$3");
}
