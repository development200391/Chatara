import { type Download, requestUploadSchema, type Upload } from "@chatara/shared";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { type PrivateOptions, requireLogin } from "../auth/guard.ts";
import { idParamsSchema, parseInput } from "../errors.ts";
import { requestUpload, requireReadable } from "./files.ts";
import type { FileStorage } from "./storage.ts";

export async function fileRoutes(
  app: FastifyInstance,
  { db, jwtSecret, redis, storage }: PrivateOptions & { redis: Redis; storage: FileStorage },
) {
  requireLogin(app, db, jwtSecret);

  app.post("/uploads", async (request): Promise<Upload> => {
    const input = parseInput(requestUploadSchema, request.body);
    return { url: await requestUpload({ db, redis, storage }, request.session.userId, input) };
  });

  app.get("/files/:id", async (request): Promise<Download> => {
    const { id } = parseInput(idParamsSchema, request.params);
    await requireReadable(db, request.session.userId, id);
    return { url: await storage.downloadUrl(id) };
  });
}
