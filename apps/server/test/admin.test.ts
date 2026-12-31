import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { devices, reports, users } from "../src/db/schema.ts";
import { createTempDatabase } from "./tempDatabase.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!process.env.DATABASE_URL)("perintah pengelola", () => {
  // Database sendiri, supaya laporan dan akunnya tidak bercampur dengan tes lain.
  let temp: Awaited<ReturnType<typeof createTempDatabase>>;
  beforeAll(async () => {
    temp = await createTempDatabase();
  });
  afterAll(async () => {
    await temp.drop();
  });

  const run = (...args: string[]) =>
    new Promise<{ code: number; output: string }>((resolve) => {
      const env = {
        ...process.env,
        DATABASE_URL: temp.url,
        REDIS_URL: "redis://127.0.0.1:6380",
        JWT_SECRET: "rahasia-khusus-tes-minimal-32-karakter",
      };
      execFile(process.execPath, ["src/admin.ts", ...args], { cwd: root, env }, (error, out, err) =>
        resolve({ code: error ? Number(error.code) : 0, output: out + err }),
      );
    });
  const person = async (phone: string) => {
    const [user] = await temp.db.insert(users).values({ phone, name: "Ani" }).returning();
    const userId = user?.id as string;
    await temp.db
      .insert(devices)
      .values({ userId, platform: "android", name: "HP", refreshTokenHash: phone });
    return userId;
  };
  const rowOf = async (id: string) =>
    (await temp.db.select().from(users).where(eq(users.id, id)))[0];

  test("laporan menampilkan yang dilaporkan", async () => {
    const [bad, reporter] = [await person("+62999111000001"), await person("+62999111000002")];
    await temp.db.insert(reports).values({ reporterId: reporter, reportedId: bad, reason: "scam" });
    const { code, output } = await run("laporan");
    expect(code, output).toBe(0);
    expect(output).toContain("+62999111000001");
    expect(output).toContain("scam");
    expect(output).not.toContain("+62999111000002");
  }, 20_000);

  test("hapus <nomor> menghapus akunnya", async () => {
    const id = await person("+62999111000003");
    const { code, output } = await run("hapus", "+62999111000003");
    expect(code, output).toBe(0);
    expect(await rowOf(id)).toMatchObject({ phone: null, name: null });
    expect((await rowOf(id))?.deletedAt).toBeInstanceOf(Date);
  }, 20_000);

  test.each([
    ["nomor tak dikenal", ["hapus", "+62999111999999"]],
    ["nomor yang salah", ["hapus", "abc"]],
    ["hapus tanpa nomor", ["hapus"]],
    ["perintah tak dikenal", ["apa"]],
    ["tanpa perintah", []],
  ])(
    "%s: keluar dengan kode 1",
    async (_name, args) => {
      const before = await temp.db.select().from(users);
      const { code, output } = await run(...args);
      expect(code, output).toBe(1);
      expect(await temp.db.select().from(users)).toEqual(before);
    },
    20_000,
  );
});
