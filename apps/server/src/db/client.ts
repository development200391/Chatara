import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export function createDatabase(url: string) {
  const pool = new pg.Pool({
    connectionString: url,
    // Termasuk menunggu giliran saat semua koneksi sedang dipakai, contohnya saat banyak pesan
    // masuk bersamaan ke satu grup.
    connectionTimeoutMillis: 5000,
  });
  // Koneksi menganggur yang putus tidak boleh mematikan server.
  // Pool membuka koneksi baru sendiri saat dibutuhkan.
  pool.on("error", () => {});

  return { db: drizzle(pool, { schema }), pool };
}

export type Database = ReturnType<typeof createDatabase>["db"];
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
