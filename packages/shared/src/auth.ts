import { z } from "zod";

/** Format internasional tanpa spasi, contoh +6281234567890. */
export const phoneSchema = z.e164();

export const platformSchema = z.enum(["android", "web", "desktop"]);

export const requestOtpSchema = z.object({
  phone: phoneSchema,
});

export const otpSentSchema = z.object({
  /** Berapa detik kode berlaku. */
  expiresIn: z.number().int(),
  /** Berapa detik sampai boleh minta kode baru. */
  resendIn: z.number().int(),
});

export const verifyOtpSchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^\d{6}$/),
  device: z.object({
    platform: platformSchema,
    name: z.string().trim().min(1).max(60),
  }),
});

export const userSchema = z.object({
  id: z.uuid(),
  phone: phoneSchema,
  /** `null` berarti profil belum diisi. */
  name: z.string().nullable(),
  about: z.string().nullable(),
  avatarKey: z.string().nullable(),
});

export const sessionSchema = z.object({
  user: userSchema,
  deviceId: z.uuid(),
  accessToken: z.string(),
  /** Tidak ada untuk web, karena dikirim lewat cookie httpOnly. */
  refreshToken: z.string().optional(),
});

export type Platform = z.infer<typeof platformSchema>;
export type OtpSent = z.infer<typeof otpSentSchema>;
export type User = z.infer<typeof userSchema>;
export type Session = z.infer<typeof sessionSchema>;
