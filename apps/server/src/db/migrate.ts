import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { loadEnv } from "../env.ts";
import { createDatabase } from "./client.ts";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

try {
  const { db, pool } = createDatabase(loadEnv().DATABASE_URL);
  try {
    await pool.query("select 1").catch((cause) => {
      throw new Error("Tidak bisa terhubung ke PostgreSQL. Sudah menjalankan pnpm db:up?", {
        cause,
      });
    });
    await migrate(db, { migrationsFolder });
    console.log("Migrasi database selesai.");
  } finally {
    await pool.end();
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
