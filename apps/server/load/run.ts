// Uji beban: banyak pengguna tersambung bersamaan dan saling mengirim pesan.
//   pnpm --filter @chatara/server load [pengguna] [detik] [pesan per menit per pengguna]
// Server harus sudah menyala dengan database yang sama. Data buatannya dihapus lagi di akhir.
// Jangan dijalankan ke server yang sedang dipakai orang.
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { ClientEvents, NewMessage, ServerEvents } from "@chatara/shared";
import { inArray } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { type Session, signAccessToken } from "../src/auth/tokens.ts";
import { createDatabase } from "../src/db/client.ts";
import { conversationMembers, conversations, devices, users } from "../src/db/schema.ts";
import { loadEnv } from "../src/env.ts";
import { findRoster } from "../src/keys/keys.ts";

const [userCount = 200, seconds = 30, perMinute = 12] = process.argv.slice(2).map(Number);
const GROUP_SIZE = 50;
/** Sebanyak ini dari pesannya dikirim ke grup, sisanya ke chat berdua. */
const GROUP_SHARE = 0.2;
const REPLY_TIMEOUT_MS = 10_000;
/** Banyaknya baris yang disimpan dalam satu perintah. */
const BATCH = 1000;

type Client = Socket<ServerEvents, ClientEvents>;
interface Person extends Session {
  direct: string;
  group: string;
}

const env = loadEnv();
const target = process.env.SERVER_URL ?? `http://127.0.0.1:${env.PORT}`;
const { db, pool } = createDatabase(env.DATABASE_URL);
const run = randomBytes(4).toString("hex");
const payload = randomBytes(300).toString("base64");

function createId() {
  const time = Date.now().toString(16).padStart(12, "0");
  const [, , , variant, rest] = randomUUID().split("-");
  const random = randomBytes(2).toString("hex").slice(1);
  return `${time.slice(0, 8)}-${time.slice(8)}-7${random}-${variant}-${rest}`;
}

const chunk = <Each>(items: Each[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

async function insertAll<Row>(rows: Row[], insert: (rows: Row[]) => Promise<unknown>) {
  for (const batch of chunk(rows, BATCH)) await insert(batch);
}

/** Setiap orang punya satu lawan bicara dan satu grup. */
async function createPeople(): Promise<Person[]> {
  const sessions = Array.from({ length: userCount }, () => ({
    userId: randomUUID(),
    deviceId: randomUUID(),
  }));
  const rooms = [
    ...chunk(sessions, 2).map((members) => ({ type: "direct" as const, members })),
    ...chunk(sessions, GROUP_SIZE).map((members) => ({ type: "group" as const, members })),
  ].map((room) => ({ ...room, id: randomUUID() }));

  await insertAll(sessions, (rows) =>
    db.insert(users).values(
      rows.map(({ userId }, index) => ({
        id: userId,
        phone: `beban-${run}-${userId}`,
        name: `Uji beban ${index}`,
      })),
    ),
  );
  await insertAll(sessions, (rows) =>
    db.insert(devices).values(
      rows.map(({ userId, deviceId }) => ({
        id: deviceId,
        userId,
        platform: "web" as const,
        name: "Uji beban",
        refreshTokenHash: randomUUID(),
      })),
    ),
  );
  await insertAll(rooms, (rows) =>
    db.insert(conversations).values(rows.map(({ id, type }) => ({ id, type, title: null }))),
  );
  await insertAll(
    rooms.flatMap(({ id, members }) =>
      members.map(({ userId }) => ({ conversationId: id, userId })),
    ),
    (rows) => db.insert(conversationMembers).values(rows),
  );

  const roomOf = new Map(
    rooms.flatMap(({ id, type, members }) =>
      members.map(({ userId }) => [`${type}:${userId}`, id] as const),
    ),
  );
  return sessions.map((session) => ({
    ...session,
    direct: roomOf.get(`direct:${session.userId}`) ?? "",
    group: roomOf.get(`group:${session.userId}`) ?? "",
  }));
}

async function removePeople(people: Person[]) {
  const rooms = [...new Set(people.flatMap(({ direct, group }) => [direct, group]))];
  await insertAll(rooms, (ids) => db.delete(conversations).where(inArray(conversations.id, ids)));
  await insertAll(people, (rows) =>
    db.delete(users).where(
      inArray(
        users.id,
        rows.map(({ userId }) => userId),
      ),
    ),
  );
}

const connectTimes: number[] = [];
const replyTimes: number[] = [];
const deliveryTimes: number[] = [];
const failures = new Map<string, number>();
const sentAt = new Map<string, number>();

const fail = (reason: string) => failures.set(reason, (failures.get(reason) ?? 0) + 1);

async function connect(person: Person): Promise<Client> {
  const startedAt = performance.now();
  const token = await signAccessToken(env.JWT_SECRET, person);
  const client: Client = io(target, {
    auth: { token },
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
  });
  client.on("message:new", ({ id }, reply) => {
    reply({ visible: true });
    const at = sentAt.get(id);
    if (at !== undefined) deliveryTimes.push(performance.now() - at);
  });
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
  });
  client.on("disconnect", (reason) => {
    if (reason !== "io client disconnect") fail(`terputus: ${reason}`);
  });
  connectTimes.push(performance.now() - startedAt);
  return client;
}

async function chat(client: Client, person: Person, roster: string, until: number) {
  const pause = 60_000 / perMinute;
  await sleep(Math.random() * pause);
  while (performance.now() < until) {
    const conversationId = Math.random() < GROUP_SHARE ? person.group : person.direct;
    const message: NewMessage = {
      id: createId(),
      conversationId,
      kind: "text",
      enc: 1,
      payload,
      roster,
    };
    const at = performance.now();
    sentAt.set(message.id, at);
    try {
      const reply = await client.timeout(REPLY_TIMEOUT_MS).emitWithAck("message:send", message);
      if (reply.ok) replyTimes.push(performance.now() - at);
      else fail(reply.message);
    } catch {
      fail("tidak dijawab");
    }
    await sleep(pause * (0.5 + Math.random()));
  }
}

function describe(times: number[]) {
  const sorted = times.toSorted((a, b) => a - b);
  const at = (share: number) => Math.round(sorted[Math.floor((sorted.length - 1) * share)] ?? 0);
  return { jumlah: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), terlama: at(1) };
}

let people: Person[] = [];
let clients: Client[] = [];
try {
  people = await createPeople();
  const [first] = people;
  if (!first) throw new Error("Penggunanya minimal satu.");
  // Tidak ada yang punya kunci, jadi daftar perangkatnya sama di semua percakapan.
  const { version } = await findRoster(db, first.userId, first.direct);

  for (const batch of chunk(people, 50)) {
    clients.push(...(await Promise.all(batch.map(connect))));
  }
  console.log(`${clients.length} pengguna tersambung ke ${target}. Mengirim ${seconds} detik...`);
  const until = performance.now() + seconds * 1000;
  await Promise.all(
    clients.map((client, index) => chat(client, people[index] ?? first, version, until)),
  );
  // Yang terakhir dikirim masih di jalan.
  await sleep(2000);

  console.log(`${(replyTimes.length / seconds).toFixed(1)} pesan per detik. Dalam milidetik:`);
  console.table({
    tersambung: describe(connectTimes),
    "dijawab server": describe(replyTimes),
    "sampai ke penerima": describe(deliveryTimes),
  });
  if (failures.size > 0) {
    console.table([...failures].map(([kesalahan, jumlah]) => ({ kesalahan, jumlah })));
    process.exitCode = 1;
  }
} finally {
  for (const client of clients) client.disconnect();
  clients = [];
  await removePeople(people);
  await pool.end();
}
