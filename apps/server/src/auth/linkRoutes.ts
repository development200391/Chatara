import { type LinkDevice, linkCodeSchema, sharedAccountSchema } from "@chatara/shared";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { z } from "zod";
import { ApiError, parseInput } from "../errors.ts";
import { type PrivateOptions, requireLogin } from "./guard.ts";
import { approveLink, findLink } from "./links.ts";

const paramsSchema = z.object({ code: linkCodeSchema });

export const linkExpired = () =>
  new ApiError(
    404,
    "not_found",
    "Kode QR sudah tidak berlaku. Tampilkan yang baru, lalu coba lagi.",
  );

/** Untuk HP yang memindai QR: melihat perangkat mana yang minta masuk, lalu menyetujuinya. */
export async function linkRoutes(
  app: FastifyInstance,
  { db, redis, jwtSecret }: PrivateOptions & { redis: Redis },
) {
  requireLogin(app, db, jwtSecret);

  app.get("/:code", async (request): Promise<LinkDevice> => {
    const { code } = parseInput(paramsSchema, request.params);
    const device = await findLink(redis, code);
    if (!device) throw linkExpired();
    return device;
  });

  app.post("/:code", async (request, reply) => {
    const { code } = parseInput(paramsSchema, request.params);
    const account = parseInput(sharedAccountSchema, request.body);
    if (!(await approveLink(redis, code, request.session, account))) throw linkExpired();
    return reply.code(204).send();
  });
}
