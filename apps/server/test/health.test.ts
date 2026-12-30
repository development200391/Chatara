import { healthSchema } from "@chatara/shared";
import { afterEach, describe, expect, test } from "vitest";
import { buildApp, type HealthChecks } from "../src/app.ts";
import { createDatabase } from "../src/db/client.ts";
import { createRedis } from "../src/redis.ts";

const up = async () => {};
const down = async () => {
  throw new Error("mati");
};

let app: ReturnType<typeof buildApp> | undefined;
afterEach(() => app?.close());

async function getHealth(checks: HealthChecks) {
  app = buildApp({ checks });
  const response = await app.inject("/health");
  return { code: response.statusCode, body: healthSchema.parse(response.json()) };
}

describe("GET /health", () => {
  test("200 kalau semua layanan jalan", async () => {
    const { code, body } = await getHealth({ database: up, redis: up });
    expect(code).toBe(200);
    expect(body.status).toBe("ok");
  });

  test("503 dan menyebut layanan yang mati", async () => {
    const { code, body } = await getHealth({ database: down, redis: up });
    expect(code).toBe(503);
    expect(body.status).toBe("degraded");
    expect(body.services).toEqual({ database: "down", redis: "ok" });
  });
});

const { DATABASE_URL, REDIS_URL } = process.env;

// Jalan di GitHub Actions. Di komputer lokal hanya kalau kedua variabel diisi.
describe.skipIf(!DATABASE_URL || !REDIS_URL)("dengan PostgreSQL dan Redis sungguhan", () => {
  test("terhubung ke keduanya", async () => {
    const { pool } = createDatabase(DATABASE_URL as string);
    const redis = createRedis(REDIS_URL as string);
    try {
      await new Promise((resolve) => redis.once("ready", resolve));
      const { body } = await getHealth({
        database: () => pool.query("select 1"),
        redis: () => redis.ping(),
      });
      expect(body.services).toEqual({ database: "ok", redis: "ok" });
    } finally {
      redis.disconnect();
      await pool.end();
    }
  });
});
