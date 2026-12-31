import { z } from "zod";

/** Berkas yang bisa diunduh, menurut nama yang dipakai di nama berkasnya. */
export const installerSchema = z.enum(["android", "windows", "mac-arm64", "mac-x64", "linux"]);

export const ANNOUNCEMENT_MAX = 300;

/** Versi yang terakhir dirilis. */
export const releaseSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  downloads: z.partialRecord(installerSchema, z.url({ protocol: /^https$/ })),
});

/** Kabar dari pengelola server. Bisa dibaca tanpa login. */
export const infoSchema = z.object({
  /** `null` berarti belum ada rilis, atau servernya tidak diatur untuk mencarinya. */
  release: releaseSchema.nullable(),
  /** Pengumuman untuk semua pengguna, contohnya kebijakan privasi yang akan berubah. */
  announcement: z.string().max(ANNOUNCEMENT_MAX).nullable(),
});

const rank = (version: string) =>
  version.split(".").reduce((sum, part) => sum * 10_000 + Number(part), 0);

export const isNewer = (version: string, current: string) => rank(version) > rank(current);

export type Installer = z.infer<typeof installerSchema>;
export type Release = z.infer<typeof releaseSchema>;
export type Info = z.infer<typeof infoSchema>;
