import { resolve } from "node:path";
import { buildApp } from "./app.ts";
import type { SendOtp } from "./auth/routes.ts";
import { createDatabase } from "./db/client.ts";
import { type Env, loadEnv } from "./env.ts";
import { createAndroidPush } from "./push/android.ts";
import { createWebPush } from "./push/web.ts";
import { createRedis } from "./redis.ts";

const env = loadEnv();
const { db, pool } = createDatabase(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL, (error) => {
  app.log.warn(`Redis tidak terhubung: ${error.message || "alamat tidak bisa dihubungi"}`);
});

const otpProviders: Record<Env["OTP_PROVIDER"], SendOtp> = {
  console: (phone, code) => app.log.info(`Kode OTP untuk ${phone}: ${code}`),
};

const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env;
// Alamat berkasnya dihitung dari folder utama, tempat .env berada.
const fcmFile =
  env.FCM_CREDENTIALS && resolve(import.meta.dirname, "../../..", env.FCM_CREDENTIALS);

const app = buildApp({
  logger: true,
  checks: {
    database: () => pool.query("select 1"),
    redis: () => redis.ping(),
  },
  auth: {
    db,
    redis,
    jwtSecret: env.JWT_SECRET,
    sendOtp: otpProviders[env.OTP_PROVIDER],
  },
  push: {
    web:
      publicKey && privateKey && subject
        ? { key: publicKey, send: createWebPush({ publicKey, privateKey, subject }) }
        : undefined,
    android: fcmFile ? await createAndroidPush(fcmFile) : undefined,
  },
});

app.addHook("onClose", async () => {
  redis.disconnect();
  await pool.end();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    app.close().then(() => process.exit(0));
  });
}

await app.listen({ host: env.HOST, port: env.PORT });
