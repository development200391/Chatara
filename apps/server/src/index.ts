import { buildApp } from "./app.ts";
import { createDatabase } from "./db/client.ts";
import { loadEnv } from "./env.ts";
import { createRedis } from "./redis.ts";

const env = loadEnv();
const { pool } = createDatabase(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL, (error) => {
  app.log.warn(`Redis tidak terhubung: ${error.message || "alamat tidak bisa dihubungi"}`);
});

const app = buildApp({
  logger: true,
  checks: {
    database: () => pool.query("select 1"),
    redis: () => redis.ping(),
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
