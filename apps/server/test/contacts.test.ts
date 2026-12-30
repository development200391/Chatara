import { errorSchema, matchedUsersSchema } from "@chatara/shared";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { users } from "../src/db/schema.ts";
import {
  call,
  database,
  expectError,
  hasServices,
  login,
  newPhone,
  redis,
  useLogin,
} from "./login.ts";

describe.skipIf(!hasServices)("cocokkan kontak", () => {
  useLogin();

  const match = (token: string | undefined, phones: string[]) =>
    call("POST", "/v1/contacts/match", token, { phones });

  test("tanpa login: 401", async () => {
    for (const token of [undefined, "sampah"]) {
      expectError(await match(token, [newPhone()]), 401, "unauthorized");
    }
  });

  test("hanya pengguna yang diminta, tanpa diri sendiri dan akun terhapus", async () => {
    const [a, b, c, deleted] = [await login(), await login(), await login(), await login()];
    await login();
    await database.db
      .update(users)
      .set({ deletedAt: new Date() })
      .where(eq(users.id, deleted.user.id));

    const response = await match(a.accessToken, [
      a.phone,
      b.phone,
      c.phone,
      deleted.phone,
      newPhone(),
    ]);
    expect(response.statusCode).toBe(200);
    const found = matchedUsersSchema.parse(response.json());
    // Skema membuang kolom asing, jadi jawaban mentahnya harus sama persis.
    expect(response.json()).toEqual(found);
    const byId = (x: { id: string }, y: { id: string }) => x.id.localeCompare(y.id);
    expect(found.sort(byId)).toEqual([b.user, c.user].sort(byId));
  });

  test("daftar kosong, lebih dari 500, atau bukan format internasional: 400", async () => {
    const a = await login();
    const phone = newPhone();
    for (const phones of [[], Array(501).fill(phone), ["081234567890"], [phone, "abc"]]) {
      expectError(await match(a.accessToken, phones), 400, "invalid_request");
    }
  });

  test("batas harian dihitung per nomor", async () => {
    const a = await login();
    const key = `contacts:${a.user.id}`;
    const phone = newPhone();
    const send = (count: number) => match(a.accessToken, Array(count).fill(phone));

    expect((await send(500)).statusCode).toBe(200);
    expect(await redis.get(key)).toBe("500");
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(86_000);
    expect(ttl).toBeLessThanOrEqual(86_400);

    await redis.set(key, 19_998, "KEEPTTL");
    expect((await send(2)).statusCode).toBe(200);
    const blocked = await send(1);
    expectError(blocked, 429, "rate_limited");
    const { message, retryAfter } = errorSchema.parse(blocked.json());
    expect(retryAfter).toBeGreaterThan(86_000);
    expect(retryAfter).toBeLessThanOrEqual(86_400);
    expect(message).toBe("Terlalu sering mencari teman dari kontak. Coba lagi dalam 24 jam.");
  });
});
