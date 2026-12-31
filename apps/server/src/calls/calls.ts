import type { CallOutcome, CallRecord, StartCall } from "@chatara/shared";
import { and, eq, getTableColumns, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import type { Session } from "../auth/tokens.ts";
import { isReachable } from "../chat/blocks.ts";
import { conversationNotFound } from "../chat/conversations.ts";
import { messageColumns, type SavedMessage, toMessage } from "../chat/messages.ts";
import type { Database, Transaction } from "../db/client.ts";
import { calls, conversationMembers, conversations, messages, users } from "../db/schema.ts";
import { ApiError } from "../errors.ts";

export type Call = typeof calls.$inferSelect;

export const callIsOver = () => new ApiError(404, "not_found", "Panggilan ini sudah berakhir.");

/** Perangkat ini yang sedang berbicara, bukan hanya milik orang yang sama. */
const isOnDevice = (deviceId: string) =>
  or(eq(calls.callerDeviceId, deviceId), eq(calls.calleeDeviceId, deviceId));

/** Mencatat panggilan yang selesai sebagai pesan dari peneleponnya. */
async function record(
  tx: Transaction,
  call: Pick<Call, "id" | "conversationId" | "kind" | "callerId" | "callerDeviceId" | "calleeId">,
  outcome: CallOutcome,
  seconds = 0,
): Promise<SavedMessage> {
  const { id, conversationId, kind, callerId, callerDeviceId, calleeId } = call;
  // Barisnya sekalian terkunci, jadi nomor urutnya tidak pernah kembar.
  const [conversation] = await tx
    .update(conversations)
    .set({ lastSeq: sql`${conversations.lastSeq} + 1` })
    .where(eq(conversations.id, conversationId))
    .returning({ seq: conversations.lastSeq });
  if (!conversation) throw conversationNotFound();
  const [saved] = await tx
    .insert(messages)
    .values({
      // Bukan ID panggilannya. Itu dibuat penelepon, dan bisa sengaja disamakan dengan pesan lain.
      id: sql`uuidv7()`,
      conversationId,
      seq: conversation.seq,
      senderId: callerId,
      senderDeviceId: callerDeviceId,
      kind: "call",
      enc: 0,
      payload: JSON.stringify({ id, kind, outcome, seconds } satisfies CallRecord),
    })
    .returning(messageColumns);
  if (!saved) throw new Error("Catatan panggilan gagal disimpan");
  return { message: toMessage(saved), memberIds: [callerId, calleeId], isNew: true };
}

/** Mulai menelepon. Kalau yang ditelepon sedang sibuk, hasilnya catatan panggilan tak terjawab. */
export function startCall(
  db: Database,
  { userId, deviceId }: Session,
  { id, conversationId, kind }: StartCall,
): Promise<{ call: Call } | { busy: SavedMessage }> {
  return db.transaction(async (tx) => {
    const members = await tx
      .select({ userId: conversationMembers.userId, type: conversations.type })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversations.id, conversationMembers.conversationId))
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          isNull(conversationMembers.leftSeq),
        ),
      );
    const callee = members.find((member) => member.userId !== userId);
    if (!members.some((member) => member.userId === userId)) throw conversationNotFound();
    if (callee?.type !== "direct") {
      throw new ApiError(400, "invalid_request", "Hanya bisa menelepon di chat 1-on-1.");
    }

    const pair = [userId, callee.userId];
    // Dikunci selalu dengan urutan yang sama, supaya dua orang yang saling menelepon pada saat
    // yang sama tidak saling menunggu.
    await tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, pair))
      .orderBy(users.id)
      .for("no key update");
    if (!(await isReachable(tx, userId, callee.userId))) {
      throw new ApiError(403, "forbidden", "Orang ini tidak bisa ditelepon.");
    }

    const others = await tx
      .select({ callerId: calls.callerId, calleeId: calls.calleeId })
      .from(calls)
      .where(or(inArray(calls.callerId, pair), inArray(calls.calleeId, pair)));
    if (others.some((other) => [other.callerId, other.calleeId].includes(userId))) {
      throw new ApiError(409, "busy", "Kamu masih di panggilan lain.");
    }
    const call = {
      id,
      conversationId,
      kind,
      callerId: userId,
      callerDeviceId: deviceId,
      calleeId: callee.userId,
    };
    if (others.length > 0) return { busy: await record(tx, call, "busy") };

    const [saved] = await tx.insert(calls).values(call).onConflictDoNothing().returning();
    if (!saved) throw new ApiError(400, "invalid_request", "ID panggilan sudah dipakai.");
    return { call: saved };
  });
}

/** Hanya satu perangkat yang bisa mengangkat. Yang terlambat mendapat jawaban "sudah berakhir". */
export async function answerCall(
  db: Database,
  { userId, deviceId }: Session,
  id: string,
): Promise<Call> {
  const [call] = await db
    .update(calls)
    .set({ calleeDeviceId: deviceId, answeredAt: sql`now()` })
    .where(and(eq(calls.id, id), eq(calls.calleeId, userId), isNull(calls.calleeDeviceId)))
    .returning();
  if (!call) throw callIsOver();
  return call;
}

/** Panggilan yang sedang berlangsung di perangkat ini. */
export async function findOwnCall(db: Database, { deviceId }: Session, id: string): Promise<Call> {
  const [call] = await db
    .select()
    .from(calls)
    .where(and(eq(calls.id, id), isOnDevice(deviceId)));
  if (!call) throw callIsOver();
  return call;
}

/** Panggilan masuk yang masih berdering. */
export async function findRinging(db: Database, userId: string): Promise<Call | undefined> {
  const [call] = await db
    .select()
    .from(calls)
    .where(and(eq(calls.calleeId, userId), isNull(calls.calleeDeviceId)));
  return call;
}

export const listCalls = (db: Database) => db.select().from(calls);

export interface EndedCall {
  call: Call;
  outcome: CallOutcome;
  saved: SavedMessage;
}

function finish(
  db: Database,
  condition: SQL | undefined,
  outcomeOf: (call: Call) => CallOutcome,
): Promise<EndedCall | undefined> {
  return db.transaction(async (tx) => {
    // Yang menghapus barisnya yang mencatat, jadi catatannya tidak pernah dobel.
    const [ended] = await tx
      .delete(calls)
      .where(condition)
      .returning({
        ...getTableColumns(calls),
        seconds: sql<number>`coalesce(extract(epoch from now() - ${calls.answeredAt}), 0)::int`,
      });
    if (!ended) return undefined;
    const { seconds, ...call } = ended;
    const outcome = call.answeredAt ? "answered" : outcomeOf(call);
    return { call, outcome, saved: await record(tx, call, outcome, seconds) };
  });
}

/** Diakhiri dari salah satu perangkat. Selama berdering, semua perangkat penerima bisa menolak. */
export const endCall = (db: Database, { userId, deviceId }: Session, id: string) =>
  finish(
    db,
    and(
      eq(calls.id, id),
      or(isOnDevice(deviceId), and(eq(calls.calleeId, userId), isNull(calls.calleeDeviceId))),
    ),
    ({ calleeId }) => (calleeId === userId ? "declined" : "missed"),
  );

/** Diakhiri server karena terlalu lama berdering. */
export const expireCall = (db: Database, id: string) =>
  finish(db, and(eq(calls.id, id), isNull(calls.calleeDeviceId)), () => "missed");

/** Diakhiri server karena salah satunya menghilang. */
export const dropCall = (db: Database, id: string) => finish(db, eq(calls.id, id), () => "missed");

/** Diakhiri server karena akunnya dihapus. */
export const dropCallOf = (db: Database, userId: string) =>
  finish(db, or(eq(calls.callerId, userId), eq(calls.calleeId, userId)), () => "missed");

/** Diakhiri server karena salah satunya memblokir yang lain. */
export const dropCallBetween = (db: Database, userId: string, otherId: string) =>
  finish(
    db,
    and(inArray(calls.callerId, [userId, otherId]), inArray(calls.calleeId, [userId, otherId])),
    () => "missed",
  );
