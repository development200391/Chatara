// Database sendiri yang dibuat lalu dihapus satu berkas tes, untuk yang mengubah semua isinya.
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { createDatabase } from "../src/db/client.ts";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

export async function createTempDatabase() {
  const main = process.env.DATABASE_URL as string;
  const name = `chatara_tes_${randomBytes(6).toString("hex")}`;
  const run = async (query: string) => {
    const client = new pg.Client({ connectionString: main });
    await client.connect();
    try {
      await client.query(query);
    } finally {
      await client.end();
    }
  };
  await run(`create database ${name}`);
  const url = Object.assign(new URL(main), { pathname: `/${name}` }).toString();
  const database = createDatabase(url);
  await migrate(database.db, { migrationsFolder });
  return {
    ...database,
    url,
    async drop() {
      await database.pool.end();
      await run(`drop database if exists ${name} with (force)`);
    },
  };
}
