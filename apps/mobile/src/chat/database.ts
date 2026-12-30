import { deleteDatabaseAsync, openDatabaseSync } from "expo-sqlite";
import { createSqliteStore } from "./store.ts";

const fileName = (userId: string) => `chatara-${userId}.db`;

export const openStore = (userId: string) =>
  createSqliteStore(openDatabaseSync(fileName(userId)), userId);

/** Dipanggil saat keluar, supaya riwayat chat tidak tertinggal. Harus sudah ditutup. */
export const deleteStore = (userId: string) => deleteDatabaseAsync(fileName(userId));
