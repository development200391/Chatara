import { type User, updateProfileSchema } from "@chatara/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { type PrivateOptions, requireLogin, unauthorized } from "./auth/guard.ts";
import { users } from "./db/schema.ts";
import { parseInput } from "./errors.ts";
import { userColumns } from "./users.ts";

export async function meRoutes(app: FastifyInstance, { db, jwtSecret }: PrivateOptions) {
  requireLogin(app, db, jwtSecret);

  app.get("/", async (request): Promise<User> => {
    const [user] = await db
      .select(userColumns)
      .from(users)
      .where(eq(users.id, request.session.userId));
    if (!user) throw unauthorized();
    return user;
  });

  app.patch("/", async (request): Promise<User> => {
    const [user] = await db
      .update(users)
      .set(parseInput(updateProfileSchema, request.body))
      .where(eq(users.id, request.session.userId))
      .returning(userColumns);
    if (!user) throw unauthorized();
    return user;
  });
}
