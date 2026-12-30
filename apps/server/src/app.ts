import type { Health, ServiceStatus } from "@chatara/shared";
import Fastify, { type FastifyServerOptions } from "fastify";
import packageJson from "../package.json" with { type: "json" };

export interface HealthChecks {
  database: () => Promise<unknown>;
  redis: () => Promise<unknown>;
}

interface AppOptions {
  checks: HealthChecks;
  logger?: FastifyServerOptions["logger"];
}

async function statusOf(check: () => Promise<unknown>): Promise<ServiceStatus> {
  try {
    await check();
    return "ok";
  } catch {
    return "down";
  }
}

export function buildApp({ checks, logger = false }: AppOptions) {
  const app = Fastify({ logger });

  app.get("/health", { logLevel: "warn" }, async (_request, reply) => {
    const [database, redis] = await Promise.all([
      statusOf(checks.database),
      statusOf(checks.redis),
    ]);
    const healthy = database === "ok" && redis === "ok";

    const body: Health = {
      status: healthy ? "ok" : "degraded",
      version: packageJson.version,
      time: new Date().toISOString(),
      services: { database, redis },
    };
    return reply.code(healthy ? 200 : 503).send(body);
  });

  return app;
}
