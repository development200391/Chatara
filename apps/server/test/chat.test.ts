import { randomUUID } from "node:crypto";
import {
  conversationListSchema,
  errorSchema,
  messagePageSchema,
  userSchema,
} from "@chatara/shared";
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { conversationMembers, conversations, messages } from "../src/db/schema.ts";
import {
  call,
  database,
  expectError,
  hasServices,
  login,
  newPhone,
  openChat,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

describe.skipIf(!hasServices)("REST chat", () => {
  useLogin();

  const pair = async () => [await login(), await login()] as const;
  const members = (id: string) =>
    database.db
      .select()
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, id));
  const setMember = (
    id: string,
    userId: string,
    values: { joinedSeq?: number; leftSeq?: number },
  ) =>
    database.db
      .update(conversationMembers)
      .set(values)
      .where(
        and(eq(conversationMembers.conversationId, id), eq(conversationMembers.userId, userId)),
      );
  const fill = async (conversationId: string, from: Login, count: number) => {
    await database.db.insert(messages).values(
      Array.from({ length: count }, (_, i) => ({
        id: uuidv7(),
        conversationId,
        seq: i + 1,
        senderId: from.user.id,
        senderDeviceId: from.deviceId,
        kind: "text",
        enc: 0,
        payload: `p${i + 1}`,
      })),
    );
    await database.db
      .update(conversations)
      .set({ lastSeq: count })
      .where(eq(conversations.id, conversationId));
  };
  const history = (token: string, id: string, query = "") =>
    call("GET", `/v1/conversations/${id}/messages${query}`, token);
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);

  test("tanpa login: 401 di semua alamat", async () => {
    const id = randomUUID();
    for (const token of [undefined, "sampah"]) {
      for (const response of [
        await call("POST", "/v1/users/lookup", token, { phone: newPhone() }),
        await call("POST", "/v1/conversations", token, { type: "direct", userId: id }),
        await call("GET", "/v1/conversations", token),
        await history(token as string, id),
      ]) {
        expectError(response, 401, "unauthorized");
      }
    }
  });

  test("lookup: ketemu, tidak ada, nomor rusak", async () => {
    const [a, b] = await pair();
    const lookup = (body: object) => call("POST", "/v1/users/lookup", a.accessToken, body);
    const found = await lookup({ phone: b.phone });
    expect(found.statusCode).toBe(200);
    expect(userSchema.parse(found.json())).toEqual(b.user);
    expectError(await lookup({ phone: newPhone() }), 404, "not_found");
    for (const body of [{ phone: "abc" }, { phone: 1 }, {}]) {
      expectError(await lookup(body), 400, "invalid_request");
    }
  });

  test("lookup ke-61 dalam sejam: 429, pengguna lain tidak terkena", async () => {
    const [a, b] = await pair();
    const lookup = (from: Login) =>
      call("POST", "/v1/users/lookup", from.accessToken, { phone: b.phone });
    for (let i = 0; i < 60; i++) expect((await lookup(a)).statusCode).toBe(200);
    const blocked = await lookup(a);
    expectError(blocked, 429, "rate_limited");
    expect(errorSchema.parse(blocked.json()).retryAfter).toBeGreaterThan(0);
    expect((await lookup(b)).statusCode).toBe(200);
  });

  test("buka chat: dari kedua sisi id sama, dua anggota", async () => {
    const [a, b] = await pair();
    const first = await openChat(a.accessToken, b.user.id);
    expect(first.type).toBe("direct");
    expect(first.lastSeq).toBe(0);
    expect(first.members.map((m) => m.id).sort()).toEqual([a.user.id, b.user.id].sort());
    expect((await openChat(a.accessToken, b.user.id)).id).toBe(first.id);
    expect((await openChat(b.accessToken, a.user.id)).id).toBe(first.id);
    expect(await members(first.id)).toHaveLength(2);
  });

  test("buka chat 10 kali paralel dari dua sisi: satu percakapan", async () => {
    const [a, b] = await pair();
    const all = await Promise.all(
      range(1, 10).map((i) =>
        i % 2 ? openChat(a.accessToken, b.user.id) : openChat(b.accessToken, a.user.id),
      ),
    );
    expect(new Set(all.map((c) => c.id)).size).toBe(1);
    expect(await members(all[0]?.id as string)).toHaveLength(2);
  });

  test("buka chat dengan id huruf besar: percakapan yang sama", async () => {
    const [a, b] = await pair();
    const first = await openChat(a.accessToken, b.user.id);
    const second = await openChat(a.accessToken, b.user.id.toUpperCase());
    expect(second.id).toBe(first.id);
  });

  test("chat dengan diri sendiri (juga huruf besar): 400; tak dikenal: 404", async () => {
    const a = await login();
    const open = (userId: string) =>
      call("POST", "/v1/conversations", a.accessToken, { type: "direct", userId });
    expectError(await open(a.user.id), 400, "invalid_request");
    expectError(await open(randomUUID()), 404, "not_found");
    expectError(await open("abc"), 400, "invalid_request");
    expectError(await open(a.user.id.toUpperCase()), 400, "invalid_request");
  });

  test("daftar: hanya milik sendiri, tanpa yang kosong, lastSeq benar", async () => {
    const [a, b] = await pair();
    const [c, d] = await pair();
    const used = await openChat(a.accessToken, b.user.id);
    await openChat(a.accessToken, c.user.id);
    const other = await openChat(c.accessToken, d.user.id);
    await fill(used.id, a, 3);
    await fill(other.id, c, 1);
    const response = await call("GET", "/v1/conversations", a.accessToken);
    expect(response.statusCode).toBe(200);
    const list = conversationListSchema.parse(response.json());
    expect(list.map((x) => [x.id, x.lastSeq])).toEqual([[used.id, 3]]);
    expect(list[0]?.members).toHaveLength(2);
  });

  test("riwayat 120 pesan: terbaru, after, before, hasMore", async () => {
    const [a, b] = await pair();
    const { id } = await openChat(a.accessToken, b.user.id);
    await fill(id, a, 120);
    const cases: [string, number[], boolean][] = [
      ["", range(71, 120), true],
      ["?after=0", range(1, 50), true],
      ["?after=69", range(70, 119), true],
      ["?after=70", range(71, 120), false],
      ["?after=110", range(111, 120), false],
      ["?after=120", [], false],
      ["?before=121", range(71, 120), true],
      ["?before=52", range(2, 51), true],
      ["?before=51", range(1, 50), false],
      ["?before=3", [1, 2], false],
      ["?before=1", [], false],
    ];
    for (const [query, seqs, hasMore] of cases) {
      const response = await history(b.accessToken, id, query);
      expect(response.statusCode, query).toBe(200);
      const page = messagePageSchema.parse(response.json());
      expect(
        page.messages.map((m) => m.seq),
        query,
      ).toEqual(seqs);
      expect(page.hasMore, query).toBe(hasMore);
    }
  });

  test("riwayat: parameter salah 400", async () => {
    const [a, b] = await pair();
    const { id } = await openChat(a.accessToken, b.user.id);
    for (const query of [
      "?after=1&before=5",
      "?after=-1",
      "?before=-1",
      "?after=abc",
      "?before=abc",
      "?after=1.5",
      "?after=99999999999",
    ]) {
      const response = await history(a.accessToken, id, query);
      expect(response.statusCode, query).toBe(400);
      expectError(response, 400, "invalid_request");
    }
  });

  test("bukan anggota dan id tak dikenal: 404 yang sama", async () => {
    const [a, b] = await pair();
    const c = await login();
    const { id } = await openChat(a.accessToken, b.user.id);
    await fill(id, a, 2);
    const outsider = await history(c.accessToken, id);
    const unknown = await history(c.accessToken, randomUUID());
    expectError(outsider, 404, "not_found");
    expectError(unknown, 404, "not_found");
    expect(outsider.json()).toEqual(unknown.json());
  });

  test("joined_seq dan left_seq membatasi riwayat", async () => {
    const [a, b] = await pair();
    const { id } = await openChat(a.accessToken, b.user.id);
    await fill(id, a, 60);
    await setMember(id, b.user.id, { joinedSeq: 5 });
    for (const [query, seqs] of [
      ["", range(11, 60)],
      ["?after=0", range(6, 55)],
      ["?after=2", range(6, 55)],
      ["?before=10", range(6, 9)],
      ["?before=4", []],
    ] as const) {
      const page = messagePageSchema.parse((await history(b.accessToken, id, query)).json());
      expect(
        page.messages.map((m) => m.seq),
        query,
      ).toEqual(seqs);
    }
    await setMember(id, b.user.id, { leftSeq: 20 });
    const left = messagePageSchema.parse((await history(b.accessToken, id)).json());
    expect(left.messages.map((m) => m.seq)).toEqual(range(6, 20));
  });

  test("nama berisi NUL: 400", async () => {
    const a = await login();
    for (const body of [{ name: "a\0b" }, { about: "a\0b" }]) {
      expectError(await call("PATCH", "/v1/me", a.accessToken, body), 400, "invalid_request");
    }
  });
});
