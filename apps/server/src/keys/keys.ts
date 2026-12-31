import { createHash } from "node:crypto";
import type {
  AddPrekeys,
  ClaimedPrekeys,
  Envelope,
  GroupKey,
  InboxItem,
  KeyBackup,
  KeyStatus,
  Prekey,
  RegisterKeys,
  Roster,
} from "@chatara/shared";
import { KEYS_AT_ONCE, PREKEY_MAX } from "@chatara/shared";
import { and, asc, count, eq, inArray, isNull, ne, not, or, sql } from "drizzle-orm";
import { unauthorized } from "../auth/guard.ts";
import { isUsable, revokedColumns } from "../auth/sessions.ts";
import type { Session } from "../auth/tokens.ts";
import { conversationNotFound } from "../chat/conversations.ts";
import type { Database, Transaction } from "../db/client.ts";
import {
  conversationMembers,
  deviceKeys,
  devices,
  envelopes,
  keyBackups,
  prekeys,
  users,
} from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { isAccount } from "../users.ts";

const identityColumns = {
  deviceId: deviceKeys.deviceId,
  identityKey: deviceKeys.identityKey,
  signingKey: deviceKeys.signingKey,
  certificate: deviceKeys.certificate,
};

export async function findKeyStatus(
  db: Database,
  { userId, deviceId }: Session,
): Promise<KeyStatus> {
  const [found] = await db
    .select({
      accountKey: users.accountKey,
      identityKey: deviceKeys.identityKey,
      prekeyCount: count(prekeys.key),
    })
    .from(users)
    .leftJoin(
      deviceKeys,
      and(eq(deviceKeys.deviceId, deviceId), eq(deviceKeys.accountKey, users.accountKey)),
    )
    .leftJoin(prekeys, eq(prekeys.deviceId, deviceKeys.deviceId))
    .where(eq(users.id, userId))
    .groupBy(users.id, deviceKeys.deviceId);
  if (!found) throw unauthorized();
  return { deviceId, ...found };
}

/**
 * Mencatat kunci perangkat ini. Kunci akun yang sudah ada hanya diganti kalau memang diminta, dan
 * semua perangkat lain ikut dikeluarkan. Hasilnya ID perangkat yang dikeluarkan.
 */
export function registerKeys(
  db: Database,
  { userId, deviceId }: Session,
  { accountKey, isReset, ...keys }: RegisterKeys,
): Promise<string[]> {
  return db.transaction(async (tx) => {
    // Dikunci, supaya dua perangkat yang masuk bersamaan tidak sama-sama membuat kunci akun.
    const [user] = await tx
      .select({ accountKey: users.accountKey })
      .from(users)
      .where(isAccount(userId))
      .for("update");
    if (!user) throw unauthorized();
    const isReplacing = user.accountKey && user.accountKey !== accountKey;
    if (isReplacing && !isReset) {
      throw new ApiError(409, "conflict", "Akun ini sudah punya kunci di perangkat lain.");
    }

    let revoked: { id: string }[] = [];
    if (isReplacing) {
      revoked = await tx
        .update(devices)
        .set(revokedColumns)
        .where(and(eq(devices.userId, userId), ne(devices.id, deviceId), isNull(devices.revokedAt)))
        .returning({ id: devices.id });
      // Terkunci dengan kunci akun yang lama, jadi tidak bisa dibuka lagi.
      await tx.delete(keyBackups).where(eq(keyBackups.userId, userId));
    }
    await tx.update(users).set({ accountKey }).where(eq(users.id, userId));

    const [taken] = await tx
      .select({ deviceId: devices.id, userId: devices.userId })
      .from(deviceKeys)
      .innerJoin(devices, eq(devices.id, deviceKeys.deviceId))
      .where(and(eq(deviceKeys.identityKey, keys.identityKey), ne(devices.id, deviceId)));
    // Kalau dibiarkan, pengirim melihat dua orang dengan kunci yang sama dan menolak keduanya.
    if (taken && taken.userId !== userId) {
      throw new ApiError(400, "invalid_request", "Kunci perangkat ini sudah dipakai.");
    }
    if (taken) await tx.delete(deviceKeys).where(eq(deviceKeys.deviceId, taken.deviceId));

    // Kunci sekali pakai dan kiriman untuk kunci yang lama tidak berguna lagi.
    await tx
      .delete(deviceKeys)
      .where(and(eq(deviceKeys.deviceId, deviceId), ne(deviceKeys.identityKey, keys.identityKey)));
    await tx
      .insert(deviceKeys)
      .values({ deviceId, accountKey, ...keys })
      .onConflictDoUpdate({ target: deviceKeys.deviceId, set: { accountKey, ...keys } });
    return revoked.map(({ id }) => id);
  });
}

const keysMissing = () =>
  new ApiError(409, "conflict", "Kunci perangkat ini belum terdaftar. Buka ulang aplikasinya.");

export function addPrekeys(
  db: Database,
  deviceId: string,
  { prekeys: added, fallback }: AddPrekeys,
) {
  return db.transaction(async (tx) => {
    // Dikunci, supaya permintaan yang bersamaan tidak melewati batasnya.
    const [device] = await tx
      .select({ id: deviceKeys.deviceId })
      .from(deviceKeys)
      .where(eq(deviceKeys.deviceId, deviceId))
      .for("update");
    if (!device) throw keysMissing();
    if (fallback) {
      await tx.update(deviceKeys).set({ fallback }).where(eq(deviceKeys.deviceId, deviceId));
    }
    if (added.length > 0) {
      await tx
        .insert(prekeys)
        .values(added.map((prekey) => ({ deviceId, ...prekey })))
        .onConflictDoNothing();
    }
    const [total] = await tx
      .select({ count: count() })
      .from(prekeys)
      .where(eq(prekeys.deviceId, deviceId));
    if ((total?.count ?? 0) > PREKEY_MAX) {
      throw new ApiError(400, "invalid_request", "Kunci sekali pakainya sudah cukup.");
    }
  });
}

/** Perangkat semua anggota yang sudah menyiapkan kuncinya. */
export async function findRoster(
  db: Database | Transaction,
  userId: string,
  conversationId: string,
): Promise<Roster> {
  const rows = await db
    .select({ userId: users.id, accountKey: users.accountKey, device: identityColumns })
    .from(conversationMembers)
    .innerJoin(users, eq(users.id, conversationMembers.userId))
    .leftJoin(devices, and(eq(devices.userId, users.id), isUsable()))
    // Yang ditandatangani kunci akun lama tidak ikut.
    .leftJoin(
      deviceKeys,
      and(eq(deviceKeys.deviceId, devices.id), eq(deviceKeys.accountKey, users.accountKey)),
    )
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        isNull(conversationMembers.leftSeq),
      ),
    );
  if (!rows.some((row) => row.userId === userId)) throw conversationNotFound();

  const people = new Map<string, Roster["people"][number]>();
  for (const { userId, accountKey, device } of rows) {
    if (!accountKey) continue;
    const person = people.get(userId) ?? { userId, accountKey, devices: [] };
    people.set(userId, person);
    if (device) person.devices.push(device);
  }
  return { version: versionOf([...people.values()]), people: [...people.values()] };
}

function versionOf(people: Roster["people"]): string {
  const keys = people.flatMap(({ accountKey, devices }) =>
    devices.map(({ deviceId, identityKey }) => [accountKey, deviceId, identityKey].join(":")),
  );
  return createHash("sha256").update(keys.sort().join()).digest("base64url").slice(0, 22);
}

/** Yang bukan perangkat anggota percakapan ini diabaikan. */
async function keepMembers(
  db: Database,
  userId: string,
  conversationId: string,
  deviceIds: string[],
): Promise<string[]> {
  const { people } = await findRoster(db, userId, conversationId);
  const known = new Set(people.flatMap(({ devices }) => devices.map(({ deviceId }) => deviceId)));
  return [...new Set(deviceIds)].filter((id) => known.has(id));
}

/** Mengambil satu kunci untuk setiap perangkat. Kunci yang sama tidak pernah diberikan dua kali. */
export async function claimPrekeys(
  db: Database,
  userId: string,
  conversationId: string,
  requested: string[],
): Promise<ClaimedPrekeys> {
  const deviceIds = await keepMembers(db, userId, conversationId, requested);
  if (deviceIds.length === 0) return [];

  const { rows } = await db.execute<{ device_id: string } & Prekey>(sql`
    delete from ${prekeys} using (
      select picked.device_id, picked.key
      from ${deviceKeys} as owner
      cross join lateral (
        select device_id, key from ${prekeys}
        where device_id = owner.device_id
        limit 1 for update skip locked
      ) as picked
      where ${inArray(sql`owner.device_id`, deviceIds)}
    ) as picked
    where ${prekeys.deviceId} = picked.device_id and ${prekeys.key} = picked.key
    returning ${prekeys}.*`);
  const claimed = new Map(
    rows.map(({ device_id, key, signature }) => [device_id, { key, signature }]),
  );

  const empty = deviceIds.filter((id) => !claimed.has(id));
  if (empty.length > 0) {
    const fallbacks = await db
      .select({ deviceId: deviceKeys.deviceId, fallback: deviceKeys.fallback })
      .from(deviceKeys)
      .where(inArray(deviceKeys.deviceId, empty));
    for (const { deviceId, fallback } of fallbacks) if (fallback) claimed.set(deviceId, fallback);
  }
  return [...claimed].map(([deviceId, prekey]) => ({ deviceId, prekey }));
}

/** Menitipkan kiriman. Hasilnya ID perangkat yang mendapat kiriman. */
export async function saveEnvelopes(
  db: Database,
  { userId, deviceId: senderDeviceId }: Session,
  conversationId: string,
  sent: (Envelope & { deviceId: string })[],
): Promise<string[]> {
  const kept = new Set(
    await keepMembers(db, userId, conversationId, [
      ...sent.map(({ deviceId }) => deviceId),
      senderDeviceId,
    ]),
  );
  if (!kept.has(senderDeviceId)) throw keysMissing();
  const values = sent.filter(({ deviceId }) => kept.has(deviceId));
  if (values.length === 0) return [];
  await db.insert(envelopes).values(values.map((each) => ({ ...each, senderDeviceId })));
  return values.map(({ deviceId }) => deviceId);
}

export const findInbox = (db: Database, deviceId: string): Promise<InboxItem[]> =>
  db
    .select({
      id: envelopes.id,
      type: envelopes.type,
      body: envelopes.body,
      sender: { userId: devices.userId, accountKey: deviceKeys.accountKey, ...identityColumns },
    })
    .from(envelopes)
    .innerJoin(deviceKeys, eq(deviceKeys.deviceId, envelopes.senderDeviceId))
    .innerJoin(devices, eq(devices.id, envelopes.senderDeviceId))
    .where(eq(envelopes.deviceId, deviceId))
    .orderBy(asc(envelopes.id))
    .limit(KEYS_AT_ONCE);

export const clearInbox = (db: Database, deviceId: string, ids: string[]) =>
  db.delete(envelopes).where(and(eq(envelopes.deviceId, deviceId), inArray(envelopes.id, ids)));

export async function saveBackups(db: Database, userId: string, backups: KeyBackup[]) {
  // Satu perintah tidak boleh menyentuh baris yang sama dua kali. Yang tersisa nomor terkecil.
  const sorted = backups.toSorted((a, b) => b.firstIndex - a.firstIndex);
  const unique = new Map(sorted.map((each) => [`${each.senderId}:${each.groupId}`, each]));
  await db
    .insert(keyBackups)
    .values([...unique.values()].map((each) => ({ ...each, userId })))
    .onConflictDoUpdate({
      target: [keyBackups.userId, keyBackups.senderId, keyBackups.groupId],
      set: { firstIndex: sql`excluded.first_index`, body: sql`excluded.body` },
      // Yang bisa membuka lebih banyak pesan tidak boleh tergantikan.
      setWhere: sql`excluded.first_index < ${keyBackups.firstIndex}`,
    });
}

export const findBackups = (
  db: Database,
  userId: string,
  groups: GroupKey[],
): Promise<KeyBackup[]> =>
  db
    .select({
      senderId: keyBackups.senderId,
      groupId: keyBackups.groupId,
      firstIndex: keyBackups.firstIndex,
      body: keyBackups.body,
    })
    .from(keyBackups)
    .where(
      and(
        eq(keyBackups.userId, userId),
        or(
          ...groups.map(({ senderId, groupId }) =>
            and(eq(keyBackups.senderId, senderId), eq(keyBackups.groupId, groupId)),
          ),
        ),
      ),
    );

/** Kiriman dan kunci sekali pakai milik perangkat yang sudah keluar tidak akan pernah diambil. */
export async function removeUnusedKeys(db: Database) {
  const gone = db
    .select({ id: devices.id })
    .from(devices)
    .where(not(isUsable() ?? sql`true`));
  await db.delete(envelopes).where(inArray(envelopes.deviceId, gone));
  await db.delete(prekeys).where(inArray(prekeys.deviceId, gone));
}
