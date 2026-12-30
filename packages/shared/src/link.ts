import { z } from "zod";
import { deviceSchema } from "./device.ts";

const PREFIX = "chatara:masuk:";

// 16 byte dan 32 byte acak dalam base64url.
export const linkCodeSchema = z.string().regex(/^[\w-]{22}$/);
const linkSecretSchema = z.string().regex(/^[\w-]{43}$/);

/** Permintaan masuk lewat QR, dari layar yang belum masuk. */
export const linkSchema = z.object({
  /** Isi QR. Yang memindainya bisa menyetujui, tetapi tidak bisa ikut masuk. */
  code: linkCodeSchema,
  /** Hanya diketahui layar yang menampilkan QR. */
  secret: linkSecretSchema,
  /** Berapa detik kodenya berlaku. */
  expiresIn: z.number().int(),
});

export const claimLinkSchema = linkSchema.omit({ expiresIn: true });

/** Perangkat yang menampilkan QR, untuk dikonfirmasi di HP. */
export const linkDeviceSchema = deviceSchema.pick({ platform: true, name: true });

// Sengaja bukan tautan, supaya tidak bisa dibuka dari pesan atau situs lain.
export const linkToQr = (code: string) => PREFIX + code;

/** `undefined` kalau QR itu bukan untuk masuk ke Chatara. */
export const linkFromQr = (text: string) =>
  text.startsWith(PREFIX) ? linkCodeSchema.safeParse(text.slice(PREFIX.length)).data : undefined;

export type Link = z.infer<typeof linkSchema>;
export type LinkDevice = z.infer<typeof linkDeviceSchema>;
