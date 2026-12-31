import type { Health, ServiceStatus } from "@chatara/shared";
import Fastify, { type FastifyServerOptions } from "fastify";
import packageJson from "../package.json" with { type: "json" };
import { linkRoutes } from "./auth/linkRoutes.ts";
import { type AuthOptions, authRoutes } from "./auth/routes.ts";
import type { TurnOptions } from "./calls/iceServers.ts";
import { chatRoutes } from "./chat/routes.ts";
import { deviceRoutes } from "./devices.ts";
import { handleError } from "./errors.ts";
import { LOCAL_FILES_PATH } from "./files/localStorage.ts";
import { fileRoutes } from "./files/routes.ts";
import type { FileStorage } from "./files/storage.ts";
import { type InfoOptions, infoRoutes } from "./info.ts";
import { keyRoutes } from "./keys/routes.ts";
import { meRoutes } from "./me.ts";
import { createNotifier } from "./push/notify.ts";
import { pushRoutes } from "./push/routes.ts";
import type { PushSenders } from "./push/send.ts";
import { createRealtime } from "./realtime.ts";

export interface HealthChecks {
  database: () => Promise<unknown>;
  redis: () => Promise<unknown>;
}

interface AppOptions {
  checks: HealthChecks;
  /** Tanpa ini, hanya /health yang tersedia. */
  auth?: AuthOptions & { storage: FileStorage };
  /** Tanpa ini, notifikasi mati. */
  push?: PushSenders;
  /** Tanpa ini, panggilan hanya tersambung di jaringan yang sama. */
  turn?: TurnOptions | undefined;
  info?: InfoOptions;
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

export function buildApp({ checks, auth, push = {}, turn, info = {}, logger = false }: AppOptions) {
  // Alamat asli pengguna hanya dipercaya dari proxy di jaringan yang sama. Alamat itu tidak dicatat.
  const app = Fastify({ logger, trustProxy: "loopback, uniquelocal" });
  app.setErrorHandler(handleError);
  // Tanpa ini, Android menyimpan jawaban server di HP, dan isinya tertinggal setelah keluar.
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("cache-control", "no-store");
  });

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

  app.register(infoRoutes, { ...info, prefix: "/v1/info" });

  if (auth) {
    const notify = createNotifier({ db: auth.db, senders: push, log: app.log });
    const options = { ...auth, realtime: createRealtime(app, { ...auth, notify, turn }) };
    app.register(authRoutes, { ...options, prefix: "/v1/auth" });
    app.register(linkRoutes, { ...options, prefix: "/v1/link" });
    app.register(meRoutes, { ...options, prefix: "/v1/me" });
    app.register(deviceRoutes, { ...options, prefix: "/v1/devices" });
    app.register(keyRoutes, { ...options, prefix: "/v1" });
    app.register(chatRoutes, { ...options, prefix: "/v1" });
    app.register(fileRoutes, { ...options, prefix: "/v1" });
    if (auth.storage.routes) app.register(auth.storage.routes, { prefix: LOCAL_FILES_PATH });
    app.register(pushRoutes, { ...options, senders: push, prefix: "/v1/push" });
  }

  return app;
}
