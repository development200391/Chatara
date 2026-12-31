import { ANNOUNCEMENT_MAX } from "@chatara/shared";
import { z } from "zod";

// Baris yang dibiarkan kosong di .env sama dengan tidak diisi.
const optional = z
  .string()
  .transform((value) => value || undefined)
  .optional();

const VAPID = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;
const TURN = ["TURN_URL", "TURN_SECRET"] as const;
const S3 = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY"] as const;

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
    STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
    STORAGE_DIR: z.string().min(1).default(".data/files"),
    S3_ENDPOINT: optional.pipe(z.url({ protocol: /^https?$/ }).optional()),
    S3_REGION: z.string().min(1).default("us-east-1"),
    S3_BUCKET: optional,
    S3_ACCESS_KEY: optional,
    S3_SECRET_KEY: optional,
    // Keduanya kosong berarti panggilan hanya tersambung di jaringan yang sama. Alamatnya bisa
    // beberapa, dipisah koma.
    TURN_URL: optional.pipe(
      z
        .string()
        .regex(/^turns?:[^\s,]+(,turns?:[^\s,]+)*$/)
        .transform((urls) => urls.split(","))
        .optional(),
    ),
    TURN_SECRET: optional.pipe(z.string().min(32).optional()),
    // Kosong berarti kesalahan di server hanya dicatat di log.
    ALERT_URL: optional.pipe(z.url({ protocol: /^https?$/ }).optional()),
    ANNOUNCEMENT: optional.pipe(z.string().max(ANNOUNCEMENT_MAX).optional()),
    // Kosong berarti tidak ada pemberitahuan versi baru, dan halaman unduhannya kosong.
    RELEASES_REPO: optional.pipe(
      z
        .string()
        .regex(/^[\w.-]+\/[\w.-]+$/)
        .optional(),
    ),
  })
  .superRefine((env, context) => {
    const isEmpty = (name: keyof typeof env) => !env[name];
    const missing = [
      ...(VAPID.every(isEmpty) ? [] : VAPID.filter(isEmpty)),
      ...(TURN.every(isEmpty) ? [] : TURN.filter(isEmpty)),
      ...(env.STORAGE_DRIVER === "s3" ? S3.filter(isEmpty) : []),
    ];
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
