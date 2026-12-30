import { DatabaseSync } from "node:sqlite";
import type { Database } from "../src/chat/store.ts";

/** Pengganti `expo-sqlite` di tes, memakai SQLite milik Node. */
export function nodeDatabase(path = ":memory:"): Database {
  const db = new DatabaseSync(path);
  return {
    execSync: (source) => db.exec(source),
    runSync: (source, params) => db.prepare(source).run(...params),
    getAllSync: <Row>(source: string, params: (string | number | null)[]) =>
      db.prepare(source).all(...params) as Row[],
    withTransactionSync(task) {
      db.exec("BEGIN");
      try {
        task();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    closeSync: () => db.close(),
  };
}
