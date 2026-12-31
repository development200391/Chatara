// Definisi tabel database.
// Setelah mengubah file ini, jalankan: pnpm db:generate, lalu pnpm db:migrate
import type { CallKind, Envelope, Platform, Prekey, ReportReason } from "@chatara/shared";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    /** Kosong setelah akunnya dihapus, supaya nomornya bisa mendaftar lagi. */
    phone: text("phone").unique(),
    name: text("name"),
    about: text("about"),
    avatarKey: uuid("avatar_key").references((): AnyPgColumn => files.id),
    /** Bagian publik dari kunci akun, yang menandatangani semua perangkatnya. */
    accountKey: text("account_key"),
    /** Status online, terakhir dilihat, dan sedang mengetik boleh dilihat orang lain. */
    showsActivity: boolean("shows_activity").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("users_avatar_key_idx").on(table.avatarKey)],
);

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
  (table) => [
    index("devices_user_id_idx").on(table.userId),
    index("devices_push_token_idx").on(table.pushToken),
  ],
);

/** Bagian publik dari kunci enkripsi setiap perangkat. Bagian rahasianya tidak pernah ke server. */
export const deviceKeys = pgTable("device_keys", {
  deviceId: uuid("device_id")
    .primaryKey()
    .references(() => devices.id, { onDelete: "cascade" }),
  /** Kunci akun yang menandatangani perangkat ini. Bisa beda dengan yang berlaku sekarang. */
  accountKey: text("account_key").notNull(),
  /** Tidak boleh sama dengan perangkat lain, supaya tidak bisa didaftarkan ulang oleh orang lain. */
  identityKey: text("identity_key").notNull().unique(),
  signingKey: text("signing_key").notNull(),
  certificate: text("certificate").notNull(),
  /** Dipakai berulang kali saat kunci sekali pakainya habis. */
  fallback: jsonb("fallback").$type<Prekey>(),
});

/** Kunci sekali pakai. Barisnya dihapus begitu diberikan ke yang mau memulai sesi. */
export const prekeys = pgTable(
  "prekeys",
  {
    deviceId: uuid("device_id")
      .notNull()
      .references(() => deviceKeys.deviceId, { onDelete: "cascade" }),
    key: text("key").notNull(),
    signature: text("signature").notNull(),
  },
  (table) => [primaryKey({ columns: [table.deviceId, table.key] })],
);

/** Kiriman terkunci antar perangkat, isinya kunci percakapan. Dihapus setelah diambil. */
export const envelopes = pgTable(
  "envelopes",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => deviceKeys.deviceId, { onDelete: "cascade" }),
    senderDeviceId: uuid("sender_device_id")
      .notNull()
      .references(() => deviceKeys.deviceId, { onDelete: "cascade" }),
    type: smallint("type").$type<Envelope["type"]>().notNull(),
    body: text("body").notNull(),
  },
  (table) => [
    index("envelopes_device_id_idx").on(table.deviceId, table.id),
    index("envelopes_sender_device_id_idx").on(table.senderDeviceId),
  ],
);

/** Kunci percakapan yang dititipkan pemilik akunnya, terkunci dengan kunci akun itu. */
export const keyBackups = pgTable(
  "key_backups",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    senderId: uuid("sender_id").notNull(),
    groupId: text("group_id").notNull(),
    firstIndex: integer("first_index").notNull(),
    body: text("body").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.senderId, table.groupId] })],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    type: text("type").$type<"direct" | "group">().notNull(),
    title: text("title"),
    avatarKey: uuid("avatar_key").references((): AnyPgColumn => files.id),
    /** Dua ID pengguna yang diurutkan, supaya satu pasangan hanya punya satu chat. */
    directKey: text("direct_key").unique(),
    lastSeq: integer("last_seq").notNull().default(0),
  },
  (table) => [index("conversations_avatar_key_idx").on(table.avatarKey)],
);

export const conversationMembers = pgTable(
  "conversation_members",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"member" | "admin">().notNull().default("member"),
    joinedSeq: integer("joined_seq").notNull().default(0),
    /** Masa keanggotaan sebelumnya, kalau ia pernah keluar lalu masuk lagi. */
    formerTerms: jsonb("former_terms")
      .$type<{ joinedSeq: number; leftSeq: number }[]>()
      .notNull()
      .default([]),
    /** Terisi kalau sudah keluar dari percakapan. */
    leftSeq: integer("left_seq"),
    /** Judul grup saat keluar, karena judul setelahnya tidak boleh dilihat lagi. */
    leftTitle: text("left_title"),
    lastDeliveredSeq: integer("last_delivered_seq").notNull().default(0),
    lastReadSeq: integer("last_read_seq").notNull().default(0),
    mutedUntil: timestamp("muted_until", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.userId] }),
    index("conversation_members_user_id_idx").on(table.userId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => users.id),
    senderDeviceId: uuid("sender_device_id")
      .notNull()
      .references(() => devices.id),
    kind: text("kind").notNull(),
    targetId: uuid("target_id"),
    enc: smallint("enc").notNull(),
    payload: text("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("messages_conversation_id_seq_unique").on(table.conversationId, table.seq),
    index("messages_target_id_idx").on(table.targetId).where(sql`target_id is not null`),
  ],
);

/** Hanya yang sedang berlangsung. Setelah selesai, catatannya menjadi pesan di chatnya. */
export const calls = pgTable("calls", {
  id: uuid("id").primaryKey(),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  kind: text("kind").$type<CallKind>().notNull(),
  callerId: uuid("caller_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  callerDeviceId: uuid("caller_device_id")
    .notNull()
    .references(() => devices.id, { onDelete: "cascade" }),
  calleeId: uuid("callee_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Kosong selama belum diangkat. */
  calleeDeviceId: uuid("callee_device_id").references(() => devices.id, { onDelete: "cascade" }),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
});

export const blocks = pgTable(
  "blocks",
  {
    blockerId: uuid("blocker_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.blockerId, table.blockedId] }),
    index("blocks_blocked_id_idx").on(table.blockedId),
  ],
);

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    reporterId: uuid("reporter_id")
      .notNull()
      .references(() => users.id),
    reportedId: uuid("reported_id")
      .notNull()
      .references(() => users.id),
    reason: text("reason").$type<ReportReason>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("reports_reported_id_idx").on(table.reportedId)],
);

/** Hanya catatannya. Isi filenya ada di penyimpanan file, dengan ID ini sebagai namanya. */
export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id),
    size: integer("size").notNull(),
    /** Kosong untuk foto profil, foto grup, dan yang belum atau sudah tidak dipakai. */
    messageId: uuid("message_id")
      .unique()
      .references(() => messages.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("files_unused_idx").on(table.createdAt).where(sql`message_id is null`)],
);
