import { z } from "zod";

// Baris yang dibiarkan kosong di .env sama dengan tidak diisi.
const optional = z
  .string()
  .transform((value) => value || undefined)
  .optional();

const VAPID = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;

const envSchema = z
  .object({
    HOST: z.string().default("127.0.0.1"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    JWT_SECRET: z.string().min(32),
    OTP_PROVIDER: z.enum(["console"]).default("console"),
    // Ketiganya kosong berarti Web Push mati.
    VAPID_PUBLIC_KEY: optional,
    VAPID_PRIVATE_KEY: optional,
    VAPID_SUBJECT: optional,
    // Kosong berarti notifikasi Android mati.
    FCM_CREDENTIALS: optional,
  })
  .superRefine((env, context) => {
    const missing = VAPID.filter((name) => !env[name]);
    if (missing.length === VAPID.length) return;
    for (const name of missing) context.addIssue({ code: "custom", path: [name] });
  });

export type Env = z.infer<typeof envSchema>;

/** Membaca pengaturan dari .env. Berhenti dengan pesan jelas kalau ada yang kurang. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  throw new Error(
    `Pengaturan belum benar: ${names.join(", ")}. Salin .env.example menjadi .env di folder utama, lalu cek nilainya.`,
  );
}
