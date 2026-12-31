import { resolve } from "node:path";
import { createAlerts } from "./alerts.ts";
import { buildApp } from "./app.ts";
import type { SendOtp } from "./auth/routes.ts";
import { createDatabase } from "./db/client.ts";
import { type Env, loadEnv } from "./env.ts";
import { removeUnusedFiles } from "./files/files.ts";
import { createLocalStorage } from "./files/localStorage.ts";
import { createS3Storage } from "./files/s3Storage.ts";
import type { FileStorage } from "./files/storage.ts";
import { removeUnusedKeys } from "./keys/keys.ts";
import { createLogger } from "./logging.ts";
import { createAndroidPush } from "./push/android.ts";
import { createWebPush } from "./push/web.ts";
import { createRedis } from "./redis.ts";

const CLEAN_EVERY_MS = 6 * 60 * 60 * 1000;

const env = loadEnv();
const { db, pool } = createDatabase(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL, (error) => {
  app.log.warn(`Redis tidak terhubung: ${error.message || "alamat tidak bisa dihubungi"}`);
});

const otpProviders: Record<Env["OTP_PROVIDER"], SendOtp> = {
  console: (phone, code) => app.log.info(`Kode OTP untuk ${phone}: ${code}`),
};

/** Alamat berkas di .env dihitung dari folder utama, tempat .env berada. */
const fromRoot = (path: string) => resolve(import.meta.dirname, "../../..", path);

const { S3_ENDPOINT: endpoint, S3_BUCKET: bucket } = env;
const { S3_ACCESS_KEY: accessKeyId, S3_SECRET_KEY: secretAccessKey } = env;
const storage: FileStorage =
  env.STORAGE_DRIVER === "s3" && endpoint && bucket && accessKeyId && secretAccessKey
    ? createS3Storage({ endpoint, region: env.S3_REGION, bucket, accessKeyId, secretAccessKey })
    : createLocalStorage(fromRoot(env.STORAGE_DIR), env.JWT_SECRET);

const { TURN_URL: urls, TURN_SECRET: secret } = env;
const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env;

const alert =
  env.ALERT_URL &&
  createAlerts(env.ALERT_URL, () => app.log.warn("Kabar kesalahan ke ALERT_URL gagal dikirim"));

const app = buildApp({
  logger: createLogger(alert || undefined),
  checks: {
    database: () => pool.query("select 1"),
    redis: () => redis.ping(),
  },
  auth: {
    db,
    redis,
    jwtSecret: env.JWT_SECRET,
    sendOtp: otpProviders[env.OTP_PROVIDER],
    storage,
  },
  turn: urls && secret ? { urls, secret } : undefined,
  info: { repository: env.RELEASES_REPO, announcement: env.ANNOUNCEMENT },
  push: {
    web:
      publicKey && privateKey && subject
        ? { key: publicKey, send: createWebPush({ publicKey, privateKey, subject }) }
        : undefined,
    android: env.FCM_CREDENTIALS
      ? await createAndroidPush(fromRoot(env.FCM_CREDENTIALS))
      : undefined,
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
if (process.env.NODE_ENV === "production" && env.OTP_PROVIDER === "console") {
  app.log.warn("Kode OTP tidak dikirim ke pengguna, hanya dicetak di log ini");
}

function removeUnused() {
  removeUnusedFiles(db, storage).catch((error) => app.log.error(error, "Gagal membersihkan file"));
  removeUnusedKeys(db).catch((error) => app.log.error(error, "Gagal membersihkan kunci"));
}
removeUnused();
setInterval(removeUnused, CLEAN_EVERY_MS).unref();
