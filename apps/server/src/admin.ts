// Perintah untuk pengelola server:
//   node src/admin.ts laporan           orang yang dilaporkan
//   node src/admin.ts hapus <nomor>     menghapus akun, contohnya +6281234567890
//   node src/admin.ts setelah-pulih     dijalankan pulihkan.sh setelah memulihkan cadangan
import { setTimeout as sleep } from "node:timers/promises";
import { phoneSchema } from "@chatara/shared";
import { count, countDistinct, desc, eq, max } from "drizzle-orm";
import { deleteAccount } from "./account.ts";
import { createDatabase, type Database } from "./db/client.ts";
import { repairAfterRestore } from "./db/restore.ts";
import { devices, reports, users } from "./db/schema.ts";
import { loadEnv } from "./env.ts";

const listReported = (db: Database) =>
  db
    .select({
      nomor: users.phone,
      alasan: reports.reason,
      laporan: count(),
      pelapor: countDistinct(reports.reporterId),
      terakhir: max(reports.createdAt),
    })
    .from(reports)
    .innerJoin(users, eq(users.id, reports.reportedId))
    .groupBy(users.id, reports.reason)
    .orderBy(desc(countDistinct(reports.reporterId)));

async function deleteByPhone(db: Database, input: string) {
  const [found] = await db
    .select({ userId: users.id, deviceId: devices.id })
    .from(users)
    .innerJoin(devices, eq(devices.userId, users.id))
    .where(eq(users.phone, phoneSchema.parse(input)))
    .limit(1);
  if (!found) throw new Error("Tidak ada akun dengan nomor ini.");
  await deleteAccount(db, found);
}

const { db, pool } = createDatabase(loadEnv().DATABASE_URL);

/** Setelah dipulihkan, database masih memutar ulang catatan perubahannya sebelum bisa ditulis. */
async function waitUntilWritable() {
  while ((await pool.query("select pg_is_in_recovery() as busy")).rows[0].busy) await sleep(1000);
}

const [command, input] = process.argv.slice(2);
try {
  if (command === "laporan") {
    console.table(await listReported(db));
  } else if (command === "hapus" && input) {
    await deleteByPhone(db, input);
    console.log("Akunnya terhapus. Jalankan ulang server, supaya aplikasi yang terbuka ikut tahu.");
  } else if (command === "setelah-pulih") {
    await waitUntilWritable();
    await repairAfterRestore(db);
    console.log("Database siap dipakai lagi.");
  } else {
    throw new Error("Perintahnya: laporan, hapus <nomor>, atau setelah-pulih.");
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
