import { z } from "zod";
import { loginResultSchema } from "./auth.ts";
import { deviceSchema } from "./device.ts";
import { publicKeySchema, sharedAccountSchema } from "./keys.ts";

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

/** Setelah disetujui, layar itu juga mendapat kunci akunnya. */
export const claimedLinkSchema = loginResultSchema.extend({ account: sharedAccountSchema });

/** Perangkat yang menampilkan QR, untuk dikonfirmasi di HP. */
export const linkDeviceSchema = deviceSchema.pick({ platform: true, name: true });

/** Isi QR. Kuncinya tidak lewat server, jadi server tidak bisa menukarnya. */
const linkQrSchema = z.object({
  code: linkCodeSchema,
  identityKey: publicKeySchema,
  prekey: publicKeySchema,
});

// Sengaja bukan tautan, supaya tidak bisa dibuka dari pesan atau situs lain.
export const linkToQr = ({ code, identityKey, prekey }: LinkQr) =>
  PREFIX + [code, identityKey, prekey].join(":");

/** `undefined` kalau QR itu bukan untuk masuk ke Chatara. */
export function linkFromQr(text: string): LinkQr | undefined {
  if (!text.startsWith(PREFIX)) return undefined;
  const [code, identityKey, prekey] = text.slice(PREFIX.length).split(":");
  return linkQrSchema.safeParse({ code, identityKey, prekey }).data;
}

export type LinkQr = z.infer<typeof linkQrSchema>;
export type ClaimedLink = z.infer<typeof claimedLinkSchema>;
export type Link = z.infer<typeof linkSchema>;
export type LinkDevice = z.infer<typeof linkDeviceSchema>;
