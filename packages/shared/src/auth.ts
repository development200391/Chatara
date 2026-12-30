import { z } from "zod";
import { platformSchema } from "./device.ts";
import { phoneSchema } from "./phone.ts";
import { withoutNull } from "./text.ts";
import { userSchema } from "./user.ts";

export const requestOtpSchema = z.object({
  phone: phoneSchema,
});

export const otpSentSchema = z.object({
  /** Berapa detik kode berlaku. */
  expiresIn: z.number().int(),
  /** Berapa detik sampai boleh minta kode baru. */
  resendIn: z.number().int(),
});

/** Perangkat yang sedang masuk. */
const newDeviceSchema = z.object({
  platform: platformSchema,
  name: withoutNull(z.string().trim().min(1).max(60)),
});

export const verifyOtpSchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^\d{6}$/),
  device: newDeviceSchema,
});

export const createLinkSchema = z.object({ device: newDeviceSchema });

/** Web tidak mengirim ini, karena tokennya ada di cookie httpOnly. */
export const refreshSchema = z.object({
  refreshToken: z.string().min(1).max(200),
});

export const tokensSchema = z.object({
  accessToken: z.string(),
  /** Tidak ada untuk web, karena dikirim lewat cookie httpOnly. */
  refreshToken: z.string().optional(),
});

export const loginResultSchema = tokensSchema.extend({
  user: userSchema,
  deviceId: z.uuid(),
});

export type OtpSent = z.infer<typeof otpSentSchema>;
export type Tokens = z.infer<typeof tokensSchema>;
export type LoginResult = z.infer<typeof loginResultSchema>;
