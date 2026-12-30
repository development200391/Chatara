// Definisi tabel database.
// Setelah mengubah file ini, jalankan: pnpm db:generate, lalu pnpm db:migrate
import type { Platform } from "@chatara/shared";
import { sql } from "drizzle-orm";
import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().default(sql`uuidv7()`),
  phone: text("phone").notNull().unique(),
  name: text("name"),
  about: text("about"),
  avatarKey: text("avatar_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const devices = pgTable(
  "devices",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platform: text("platform").$type<Platform>().notNull(),
    name: text("name").notNull(),
    refreshTokenHash: text("refresh_token_hash").notNull().unique(),
    pushToken: text("push_token"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("devices_user_id_idx").on(table.userId)],
);
