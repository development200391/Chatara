import { z } from "zod";

export const errorCodeSchema = z.enum([
  "invalid_request",
  "otp_wrong",
  "otp_expired",
  "rate_limited",
  "unauthorized",
  "forbidden",
  "not_found",
  /** Sudah diubah dari perangkat lain. Ambil yang terbaru, lalu coba lagi. */
  "conflict",
  /** Salah satunya masih di panggilan lain. */
  "busy",
  "internal",
]);

/** Bentuk semua jawaban gagal dari API. */
export const errorSchema = z.object({
  error: errorCodeSchema,
  message: z.string(),
  /** Hanya untuk "rate_limited": berapa detik sampai boleh mencoba lagi. */
  retryAfter: z.number().int().optional(),
});

export type ErrorCode = z.infer<typeof errorCodeSchema>;
export type ErrorBody = z.infer<typeof errorSchema>;
