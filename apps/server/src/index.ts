import { buildApp } from "./app.ts";
import type { SendOtp } from "./auth/routes.ts";
import { createDatabase } from "./db/client.ts";
import { type Env, loadEnv } from "./env.ts";
import { createRedis } from "./redis.ts";

const env = loadEnv();
const { db, pool } = createDatabase(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL, (error) => {
  app.log.warn(`Redis tidak terhubung: ${error.message || "alamat tidak bisa dihubungi"}`);
});

const otpProviders: Record<Env["OTP_PROVIDER"], SendOtp> = {
  console: (phone, code) => app.log.info(`Kode OTP untuk ${phone}: ${code}`),
};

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
