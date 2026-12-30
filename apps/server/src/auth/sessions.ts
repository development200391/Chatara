import type { User } from "@chatara/shared";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { devices, users } from "../db/schema.ts";
import { userColumns } from "../users.ts";
import { hashRefreshToken, nextRefreshToken, type Session } from "./tokens.ts";

/** Perangkat yang tidak dipakai selama ini harus login ulang. */
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

type NewDevice = Omit<typeof devices.$inferInsert, "userId">;

/** Masuk ke akun dengan nomor ini, atau membuatnya kalau belum ada, lalu mencatat perangkatnya. */
export function createSession(db: Database, phone: string, device: NewDevice) {
  return db.transaction(async (tx): Promise<{ user: User; deviceId: string }> => {
    const [user] = await tx
      .insert(users)
      .values({ phone })
      // Mengisi nilai yang sama, supaya baris yang sudah ada ikut dikembalikan.
      .onConflictDoUpdate({ target: users.phone, set: { phone: sql`excluded.phone` } })
      .returning(userColumns);
    if (!user) throw new Error("Pengguna gagal disimpan");

    const [saved] = await tx
      .insert(devices)
      .values({ ...device, userId: user.id })
      .returning({ id: devices.id });
    if (!saved) throw new Error("Perangkat gagal disimpan");

    return { user, deviceId: saved.id };
  });
}

/** Belum dikeluarkan, dan belum terlalu lama tidak dipakai. */
export const isUsable = () =>
  and(
    isNull(devices.revokedAt),
    gt(devices.lastSeenAt, sql`now() - make_interval(secs => ${SESSION_TTL_SECONDS})`),
  );

/** Cocok dengan token yang sedang berlaku, atau token tepat sebelumnya. */
const ownsToken = (secret: string, token: string) =>
  and(
    inArray(devices.refreshTokenHash, [
      hashRefreshToken(token),
      hashRefreshToken(nextRefreshToken(secret, token)),
    ]),
    isNull(devices.revokedAt),
  );

/**
 * Mengganti token refresh. Hasilnya `undefined` kalau tokennya tidak berlaku.
 * Satu perintah SQL, supaya dua permintaan bersamaan tidak saling membatalkan.
 */
export async function refreshSession(
  db: Database,
  secret: string,
  token: string,
): Promise<(Session & { refreshToken: string }) | undefined> {
  const refreshToken = nextRefreshToken(secret, token);
  const [session] = await db
    .update(devices)
    .set({ refreshTokenHash: hashRefreshToken(refreshToken), lastSeenAt: sql`now()` })
    .where(and(ownsToken(secret, token), isUsable()))
    .returning({ userId: devices.userId, deviceId: devices.id });
  return session && { ...session, refreshToken };
}

/** Isi kolom perangkat yang dikeluarkan. Alamat notifikasinya ikut dihapus. */
export const revokedColumns = {
  revokedAt: sql`coalesce(${devices.revokedAt}, now())`,
  pushToken: null,
};

/** Mengembalikan ID perangkat yang dikeluarkan, atau `undefined` kalau tokennya tidak berlaku. */
export async function revokeSession(
  db: Database,
  secret: string,
  token: string,
): Promise<string | undefined> {
  const [revoked] = await db
    .update(devices)
    .set(revokedColumns)
    .where(ownsToken(secret, token))
    .returning({ id: devices.id });
  return revoked?.id;
}

export async function isActive(db: Database, { userId, deviceId }: Session): Promise<boolean> {
  const rows = await db
    .select({ id: devices.id })
    .from(devices)
    .where(and(eq(devices.id, deviceId), eq(devices.userId, userId), isNull(devices.revokedAt)));
  return rows.length > 0;
}
