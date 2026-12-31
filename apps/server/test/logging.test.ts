import { DrizzleQueryError } from "drizzle-orm";
import Fastify from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createDatabase } from "../src/db/client.ts";
import { users } from "../src/db/schema.ts";
import { toFailure } from "../src/errors.ts";
import { createLogger, describeError } from "../src/logging.ts";

const phone = "+6281234509876";
const queryError = () =>
  new DrizzleQueryError(
    'select * from "users" where "phone" = $1',
    [phone],
    Object.assign(new Error("koneksi putus"), { code: "08006" }),
  );

/** Fastify dengan logger server, yang barisnya ditampung. */
function logged(onError?: (error: Error) => void) {
  const lines: string[] = [];
  const logger = createLogger(onError) as object;
  const stream = { write: (line: string) => void lines.push(line) };
  const app = Fastify({ logger: { ...logger, stream } });
  return { app, lines, text: () => lines.join("") };
}

describe("describeError", () => {
  test("kesalahan database: tanpa params, tapi ada kode dan perintahnya", () => {
    const described = describeError(queryError());
    expect(described).toMatchObject({
      message: "koneksi putus",
      code: "08006",
      query: 'select * from "users" where "phone" = $1',
    });
    expect(described.stack).toContain("at ");
    expect(JSON.stringify(described)).not.toContain(phone);
  });

  test("kesalahan biasa: jenis, pesan, dan tempatnya", () => {
    const described = describeError(new TypeError("salah"));
    expect(described).toMatchObject({ type: "TypeError", message: "salah" });
    expect(described.stack.split("\n").every((line) => /^\s+at /.test(line))).toBe(true);
    expect(described).not.toHaveProperty("query");
  });
});

describe("createLogger", () => {
  test("log permintaan tanpa alamat IP", async () => {
    const { app, text } = logged();
    app.get("/a", async () => "ok");
    await app.inject({
      url: "/a",
      remoteAddress: "203.0.113.77",
      headers: { "x-forwarded-for": "198.51.100.88" },
    });
    await app.close();
    expect(text()).toContain('"url":"/a"');
    expect(text()).not.toMatch(/203\.0\.113\.77|198\.51\.100\.88|remoteAddress/);
  });

  test("onError dipanggil untuk error, tidak untuk warn atau teks saja", async () => {
    const onError = vi.fn();
    const { app } = logged(onError);
    const [first, second, third] = [new Error("1"), new Error("2"), new Error("3")];
    app.log.error(first);
    app.log.error({ err: second }, "gagal");
    app.log.fatal(third);
    app.log.warn(new Error("peringatan"));
    app.log.warn({ err: new Error("peringatan") });
    app.log.info({ err: new Error("info") });
    app.log.error("teks saja");
    app.log.error({ lain: 1 });
    await app.close();
    expect(onError.mock.calls.map(([error]) => error)).toEqual([first, second, third]);
  });

  test("onError juga dipanggil dari log permintaan", async () => {
    const onError = vi.fn();
    const { app } = logged(onError);
    app.get("/a", async (request) => {
      request.log.error(new Error("dari permintaan"));
      return "ok";
    });
    await app.inject({ url: "/a" });
    await app.close();
    expect(onError).toHaveBeenCalledOnce();
  });

  const ways: [string, (app: ReturnType<typeof logged>["app"], error: Error) => void][] = [
    ["log.error(error, pesan)", (app, error) => app.log.error(error, "gagal")],
    ["log.error(error)", (app, error) => app.log.error(error)],
    ["log.error({ err })", (app, error) => app.log.error({ err: error })],
    ["log.warn(error, pesan)", (app, error) => app.log.warn(error, "gagal")],
    ["toFailure", (app, error) => void toFailure(error, app.log)],
  ];

  test.each(ways)("%s: nomor HP dari params tidak masuk log", async (_name, write) => {
    const { app, lines, text } = logged();
    write(app, queryError());
    await app.close();
    expect(lines).toHaveLength(1);
    expect(text()).not.toContain(phone);
  });

  test.skipIf(!process.env.DATABASE_URL)(
    "kesalahan database sungguhan: nomor HP tidak masuk log",
    async () => {
      const { db, pool } = createDatabase(process.env.DATABASE_URL as string);
      const { app, lines, text } = logged();
      const number = "+62999000111222";
      // Gagal karena ID-nya bukan UUID, jadi tidak ada yang tersimpan.
      const error = await db
        .insert(users)
        .values({ id: "bukan-uuid", phone: number })
        .then(
          () => undefined,
          (failure: Error) => failure,
        );
      await pool.end();
      expect(error).toBeInstanceOf(DrizzleQueryError);
      toFailure(error, app.log);
      await app.close();
      expect(lines).toHaveLength(1);
      expect(text()).not.toContain(number);
    },
  );
});
