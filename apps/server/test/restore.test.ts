import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createGroup, removeMember } from "../src/chat/groups.ts";
import { listMessages, saveMessage } from "../src/chat/messages.ts";
import { repairAfterRestore } from "../src/db/restore.ts";
import {
  conversationMembers,
  conversations,
  deviceKeys,
  devices,
  messages,
  prekeys,
  users,
} from "../src/db/schema.ts";
import { findRoster } from "../src/keys/keys.ts";
import { uuidv7 } from "./login.ts";
import { createTempDatabase } from "./tempDatabase.ts";

describe.skipIf(!process.env.DATABASE_URL)("setelah database dipulihkan", () => {
  let temp: Awaited<ReturnType<typeof createTempDatabase>>;
  beforeAll(async () => {
    temp = await createTempDatabase();
  });
  afterAll(async () => {
    await temp.drop();
  });

  const person = async (phone: string) => {
    const [user] = await temp.db.insert(users).values({ phone }).returning();
    const userId = user?.id as string;
    const [device] = await temp.db
      .insert(devices)
      .values({ userId, platform: "android", name: "HP", refreshTokenHash: uuidv7() })
      .returning();
    return { userId, deviceId: device?.id as string };
  };
  type Person = Awaited<ReturnType<typeof person>>;
  const chat = async (a: Person, b: Person) => {
    const [conversation] = await temp.db
      .insert(conversations)
      .values({ type: "direct", directKey: `${a.userId}:${b.userId}` })
      .returning();
    const id = conversation?.id as string;
    await temp.db
      .insert(conversationMembers)
      .values([a, b].map(({ userId }) => ({ conversationId: id, userId })));
    return id;
  };
  const say = async (who: Person, conversationId: string) => {
    const { version } = await findRoster(temp.db, who.userId, conversationId);
    const id = uuidv7();
    const saved = await saveMessage(temp.db, who, {
      id,
      conversationId,
      kind: "text",
      enc: 1,
      payload: "isi",
      roster: version,
    });
    return saved.message;
  };
  const rowsOf = (id: string) =>
    temp.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(asc(messages.seq));
  const lastSeqOf = async (id: string) =>
    (await temp.db.select().from(conversations).where(eq(conversations.id, id)))[0]?.lastSeq;
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);

  test("database kosong dan percakapan tanpa pesan tidak gagal", async () => {
    await repairAfterRestore(temp.db);
    const id = await chat(await person("+62999000000001"), await person("+62999000000002"));
    await repairAfterRestore(temp.db);
    expect(await lastSeqOf(id)).toBe(0);
    expect(await rowsOf(id)).toEqual([]);
  });

  test("nomor dilompati 100, tanpa bolong; yang lama tidak berubah; prekey kosong", async () => {
    const [a, b] = [await person("+62999000000003"), await person("+62999000000004")];
    const [c, d] = [await person("+62999000000005"), await person("+62999000000006")];
    const [active, old] = [await chat(a, b), await chat(c, d)];
    await say(a, active);
    await say(b, active);
    const last = await say(a, active);
    await say(c, old);
    await temp.db
      .update(messages)
      .set({ createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) })
      .where(eq(messages.conversationId, old));
    await temp.db.insert(deviceKeys).values({
      deviceId: a.deviceId,
      accountKey: "a",
      identityKey: "i",
      signingKey: "s",
      certificate: "c",
    });
    await temp.db.insert(prekeys).values({ deviceId: a.deviceId, key: "k", signature: "s" });
    const oldBefore = await rowsOf(old);

    await repairAfterRestore(temp.db);

    expect(await lastSeqOf(active)).toBe(103);
    const rows = await rowsOf(active);
    expect(rows.map((row) => row.seq)).toEqual(range(1, 103));
    for (const row of rows.slice(3)) {
      expect(row).toMatchObject({
        kind: "delete",
        enc: 1,
        payload: "",
        targetId: last.id,
        senderId: a.userId,
        senderDeviceId: a.deviceId,
      });
    }
    expect(new Set(rows.map((row) => row.id)).size).toBe(103);
    expect(await lastSeqOf(old)).toBe(1);
    expect(await rowsOf(old)).toEqual(oldBefore);
    expect(await temp.db.$count(prekeys)).toBe(0);
    expect(await temp.db.$count(deviceKeys)).toBe(1);

    expect((await say(b, active)).seq).toBe(last.seq + 101);
    const seen: number[] = [];
    for (let after = 0; ; ) {
      const page = await listMessages(temp.db, b.userId, active, { after });
      seen.push(...page.messages.map((message) => message.seq));
      after = seen.at(-1) as number;
      if (!page.hasMore) break;
    }
    expect(seen).toEqual(range(1, 104));
  });

  /** Orang pertama adminnya, dan perangkatnya yang paling tua. */
  const group = async (...people: Person[]) => {
    const [admin, ...others] = people as [Person, ...Person[]];
    const id = uuidv7();
    const memberIds = others.map(({ userId }) => userId);
    await createGroup(temp.db, admin, { id, title: "Arisan", memberIds });
    return id;
  };
  const leave = (who: Person, id: string) => removeMember(temp.db, who, id, who.userId);

  test("pesan terakhir catatan keluar: pengisinya atas nama yang masih anggota", async () => {
    const [a, b, c] = [
      await person("+62999000000007"),
      await person("+62999000000008"),
      await person("+62999000000009"),
    ];
    const id = await group(a, b, c);
    await leave(a, id);
    const before = await rowsOf(id);
    expect(before.at(-1)).toMatchObject({ kind: "system", senderId: a.userId });

    await repairAfterRestore(temp.db);

    const filled = (await rowsOf(id)).slice(before.length);
    expect(filled.map((row) => row.seq)).toEqual(range(before.length + 1, before.length + 100));
    const senders = new Set(filled.map((row) => `${row.senderId}:${row.senderDeviceId}`));
    expect(senders.size).toBe(1);
    expect([b, c].map((who) => `${who.userId}:${who.deviceId}`)).toContain([...senders][0]);
  });

  test("grup yang semua anggotanya sudah keluar tidak gagal dan tidak diisi", async () => {
    const [a, b] = [await person("+62999000000010"), await person("+62999000000011")];
    const id = await group(a, b);
    await leave(b, id);
    await leave(a, id);
    const before = await rowsOf(id);

    await repairAfterRestore(temp.db);

    expect(await rowsOf(id)).toEqual(before);
    expect(await lastSeqOf(id)).toBe(before.at(-1)?.seq);
  });
});
