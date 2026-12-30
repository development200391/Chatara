import { buildApp } from "./app.ts";
import type { SendOtp } from "./auth/routes.ts";
import { createDatabase } from "./db/client.ts";
import { type Env, loadEnv } from "./env.ts";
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
  ...(publicKey &&
    privateKey &&
    subject && {
      push: { webKey: publicKey, send: createWebPush({ publicKey, privateKey, subject }) },
    }),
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
