import { z } from "zod";

const envSchema = z.object({
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  JWT_SECRET: z.string().min(32),
  OTP_PROVIDER: z.enum(["console"]).default("console"),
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
