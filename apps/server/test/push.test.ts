import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { type PushNotice, type PushTarget, pushConfigSchema } from "@chatara/shared";
import { eq } from "drizzle-orm";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { devices } from "../src/db/schema.ts";
import type { PushSenders, SendPush } from "../src/push/send.ts";
import {
  app,
  call,
  database,
  deviceOf,
  expectError,
  hasServices,
  login,
  newPhone,
  openChat,
  post,
  redis,
  secret,
  storage,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

const sends: { endpoint: string; notice: PushNotice }[] = [];
/** Hasil pengiriman untuk satu alamat; bawaannya terkirim. */
const results = new Map<string, "gone" | "error">();
const send: SendPush<"web"> = async ({ endpoint }, notice) => {
  sends.push({ endpoint, notice });
  if (results.get(endpoint) === "error") throw new Error("layanan push mati");
  return results.get(endpoint) === "gone" ? "gone" : "sent";
};

const androidSends: { token: string; notice: PushNotice }[] = [];
const sendAndroid: SendPush<"android"> = async ({ token }, notice) => {
  androidSends.push({ token, notice });
  return results.get(token) === "gone" ? "gone" : "sent";
};
/** Objeknya dibaca server setiap kali, jadi pengirim bisa dicabut di tengah tes. */
const senders: PushSenders = { web: { key: "kunci-publik", send }, android: sendAndroid };

const androidTarget = () => ({ type: "android" as const, token: `fcm:APA91b-${randomUUID()}` });
const subscription = (
  endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
): Extract<PushTarget, { type: "web" }> => ({
  type: "web",
  endpoint,
  keys: { p256dh: "A".repeat(87), auth: "A".repeat(22) },
});
const put = (session: Login, target: object) =>
  call("PUT", "/v1/push", session.accessToken, target);
const tokenOf = async (session: Login) => (await deviceOf(session.deviceId)).pushToken;
/** Mendaftarkan langganan baru dan mengembalikan alamatnya. */
const subscribe = async (session: Login) => {
  const target = subscription();
  expect((await put(session, target)).statusCode).toBe(204);
  return target.endpoint;
};
const sentTo = (endpoint: string) => sends.filter((item) => item.endpoint === endpoint);
const arrived = (endpoint: string, timeout = 3000) =>
  vi.waitFor(() => expect(sentTo(endpoint)).toHaveLength(1), { timeout, interval: 10 });
/** Waktu untuk notifikasi yang seharusnya tidak ada, setelah yang lain sudah terkirim. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

describe.skipIf(!hasServices)("notifikasi", () => {
  useLogin(senders);
  afterEach(() => {
    senders.android = sendAndroid;
  });

  test("GET memberi kunci publik dan android sesuai pengirim yang tersedia", async () => {
    const a = await login();
    const on = await call("GET", "/v1/push", a.accessToken);
    expect(pushConfigSchema.parse(on.json())).toEqual({ webKey: "kunci-publik", android: true });
    senders.android = undefined;
    const noAndroid = await call("GET", "/v1/push", a.accessToken);
    expect(noAndroid.json()).toEqual({ webKey: "kunci-publik", android: false });

    const off = buildApp({
      checks: { database: async () => {}, redis: async () => {} },
      auth: { db: database.db, redis, jwtSecret: secret, sendOtp: () => {}, storage },
    });
    const response = await off.inject({
      url: "/v1/push",
      headers: { authorization: `Bearer ${a.accessToken}` },
    });
    expect(response.json()).toEqual({ webKey: null, android: false });
    await off.close();
  });

  test("semua alamat mewajibkan login", async () => {
    for (const method of ["GET", "PUT", "DELETE"] as const) {
      expectError(await call(method, "/v1/push"), 401, "unauthorized");
      expectError(await call(method, "/v1/push", "sampah"), 401, "unauthorized");
    }
  });

  test("menolak alamat yang bukan layanan push", async () => {
    const a = await login("web");
    for (const endpoint of [
      "https://contoh.com/abc",
      "https://fcm.googleapis.com.contoh.com/",
      "https://contoh.com/fcm.googleapis.com",
      "https://fcm.googleapis.com@contoh.com/",
      "https://127.0.0.1/",
      "https://10.0.0.1/",
      "https://localhost:4000/",
      "http://fcm.googleapis.com/abc",
    ]) {
      expectError(await put(a, subscription(endpoint)), 400, "invalid_request");
    }
    expect(await tokenOf(a)).toBeNull();
  });

  test("menerima alamat FCM, Mozilla, Apple, dan WNS", async () => {
    const a = await login("web");
    for (const host of [
      "fcm.googleapis.com",
      "updates.push.services.mozilla.com",
      "web.push.apple.com",
      "wns2-sg2p.notify.windows.com",
    ]) {
      const target = subscription(`https://${host}/${randomUUID()}`);
      expect((await put(a, target)).statusCode).toBe(204);
      expect(JSON.parse((await tokenOf(a)) as string)).toEqual(target);
    }
  });

  test("langganan yang sama pindah dari perangkat lain; DELETE menghapus", async () => {
    const a = await login("web");
    const b = await login("web");
    const c = await login("web");
    const target = subscription();
    await put(a, target);
    const other = await subscribe(c);
    await put(b, target);
    expect(await tokenOf(a)).toBeNull();
    expect(await tokenOf(b)).toContain(target.endpoint);
    expect(await tokenOf(c)).toContain(other);

    expect((await call("DELETE", "/v1/push", b.accessToken)).statusCode).toBe(204);
    expect(await tokenOf(b)).toBeNull();
    expect(await tokenOf(c)).toContain(other);
  });

  test("logout dan keluarkan perangkat menghapus push_token", async () => {
    const phone = newPhone();
    const a = await login("android", phone);
    const b = await login("android", phone);
    await subscribe(a);
    await subscribe(b);
    expect((await post("logout", { refreshToken: a.token })).statusCode).toBe(204);
    expect(await tokenOf(a)).toBeNull();
    expect(await tokenOf(b)).not.toBeNull();

    const c = await login("android", phone);
    const removed = await call("DELETE", `/v1/devices/${b.deviceId}`, c.accessToken);
    expect(removed.statusCode).toBe(204);
    expect(await tokenOf(b)).toBeNull();
  });

  describe("pengiriman", () => {
    let url = "";
    const open: Socket[] = [];
    const unhandled = vi.fn();
    beforeAll(async () => {
      await app.listen({ port: 0, host: "127.0.0.1" });
      url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    });
    beforeEach(() => {
      process.on("unhandledRejection", unhandled);
    });
    afterEach(() => {
      for (const socket of open.splice(0)) socket.close();
      process.off("unhandledRejection", unhandled);
      unhandled.mockClear();
      sends.length = 0;
      androidSends.length = 0;
      results.clear();
    });

    /** `answer` adalah isi `reply()`. Tanpa ini, klien tidak pernah menjawab. */
    const connect = async (session: Login, answer?: unknown[]) => {
      const socket = io(url, {
        auth: { token: session.accessToken },
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
      });
      open.push(socket);
      socket.on("message:new", (_message, reply) => {
        if (answer) reply(...answer);
      });
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("connect_error", reject);
      });
      return socket;
    };
    const visible = [{ visible: true }];
    const hidden = [{ visible: false }];

    /** `a` mengirim ke `b`. `b2` tidak tersambung, jadi selalu mendapat notifikasi. */
    const chat = async () => {
      const a = await login("web");
      const b = await login("web");
      const b2 = await login("desktop", b.phone);
      const { id } = await openChat(a.accessToken, b.user.id);
      const control = await subscribe(b2);
      const sender = await connect(a, hidden);
      const say = async (payload = "isi rahasia") => {
        const input = { id: uuidv7(), conversationId: id, kind: "text", enc: 0, payload };
        const reply = await sender.timeout(3000).emitWithAck("message:send", input);
        expect(reply.ok).toBe(true);
      };
      return { a, b, id, control, say };
    };

    test("isinya hanya conversationId dan nomor atau nama pengirim", async () => {
      const { a, id, control, say } = await chat();
      await say();
      await arrived(control);
      expect(sentTo(control)[0]?.notice).toStrictEqual({ conversationId: id, title: a.phone });

      await call("PATCH", "/v1/me", a.accessToken, { name: "Budi" });
      sends.length = 0;
      await say();
      await arrived(control);
      expect(sentTo(control)[0]?.notice).toStrictEqual({ conversationId: id, title: "Budi" });
    });

    test("pengirim, termasuk perangkat lainnya, tidak mendapat", async () => {
      const { a, control, say } = await chat();
      const own = await subscribe(a);
      const a2 = await login("desktop", a.phone);
      const other = await subscribe(a2);
      await connect(a2, hidden);
      await say();
      await arrived(control);
      await settle();
      expect(sentTo(own)).toHaveLength(0);
      expect(sentTo(other)).toHaveLength(0);
    });

    test("yang terlihat tidak mendapat; yang tidak terlihat mendapat", async () => {
      const { b, control, say } = await chat();
      const seen = await subscribe(b);
      const b3 = await login("web", b.phone);
      const unseen = await subscribe(b3);
      await connect(b, visible);
      await connect(b3, hidden);
      await say();
      await arrived(control);
      await arrived(unseen);
      await settle();
      expect(sentTo(seen)).toHaveLength(0);
    });

    test("dua sambungan satu perangkat, salah satunya terlihat: tidak mendapat", async () => {
      const { b, control, say } = await chat();
      const own = await subscribe(b);
      await connect(b, hidden);
      await connect(b, visible);
      await connect(b, hidden);
      await say();
      await arrived(control);
      await settle();
      expect(sentTo(own)).toHaveLength(0);
    });

    test("perangkat yang dikeluarkan tidak mendapat", async () => {
      const { b, control, say } = await chat();
      const gone = await login("web", b.phone);
      const endpoint = await subscribe(gone);
      await call("DELETE", `/v1/devices/${gone.deviceId}`, b.accessToken);
      // Diisi lagi, supaya yang diuji penyaringnya, bukan penghapusan tokennya.
      await database.db
        .update(devices)
        .set({ pushToken: JSON.stringify(subscription(endpoint)) })
        .where(eq(devices.id, gone.deviceId));
      await say();
      await arrived(control);
      await settle();
      expect(sentTo(endpoint)).toHaveLength(0);
    });

    test("kirim ulang id yang sama: tidak disiarkan dan tidak dinotifikasi lagi", async () => {
      const { a, b, id, control } = await chat();
      const own = await subscribe(b);
      const receiver = await connect(b, hidden);
      const received = vi.fn();
      receiver.on("message:new", received);
      const sender = await connect(a, hidden);
      const input = { id: uuidv7(), conversationId: id, kind: "text", enc: 0, payload: "halo" };
      const first = await sender.timeout(3000).emitWithAck("message:send", input);
      const again = await sender.timeout(3000).emitWithAck("message:send", input);
      expect(first).toMatchObject({ ok: true, seq: 1 });
      expect(again).toEqual(first);

      await arrived(control);
      await arrived(own);
      await settle();
      expect(sentTo(control)).toHaveLength(1);
      expect(sentTo(own)).toHaveLength(1);
      expect(received).toHaveBeenCalledOnce();
    });

    test("gone menghapus token; kesalahan tidak mengganggu yang lain", async () => {
      const { b, control, say } = await chat();
      const b3 = await login("web", b.phone);
      const gone = await subscribe(b);
      const broken = await subscribe(b3);
      results.set(gone, "gone");
      results.set(broken, "error");
      await say();
      await arrived(control);
      await arrived(gone);
      await arrived(broken);
      await vi.waitFor(async () => expect(await tokenOf(b)).toBeNull());
      expect(await tokenOf(b3)).toContain(broken);
      expect(unhandled).not.toHaveBeenCalled();
    });

    const sentToAndroid = (token: string) => androidSends.filter((item) => item.token === token);

    test("HP Android mendapat lewat pengirim android; gone menghapus token", async () => {
      const { a, b, id, say } = await chat();
      const phone = await login("android", b.phone);
      const target = androidTarget();
      expect((await put(phone, target)).statusCode).toBe(204);
      await say();
      await vi.waitFor(() => expect(sentToAndroid(target.token)).toHaveLength(1));
      expect(sentToAndroid(target.token)[0]?.notice).toStrictEqual({
        conversationId: id,
        title: a.phone,
      });
      expect(JSON.parse((await tokenOf(phone)) as string)).toEqual(target);

      results.set(target.token, "gone");
      await say();
      await vi.waitFor(async () => expect(await tokenOf(phone)).toBeNull());
    });

    test("tanpa pengirim android, token yang tersimpan tidak dihapus", async () => {
      const { b, control, say } = await chat();
      const phone = await login("android", b.phone);
      const target = androidTarget();
      await put(phone, target);
      senders.android = undefined;
      await say();
      await arrived(control);
      await settle();
      expect(androidSends).toHaveLength(0);
      expect(JSON.parse((await tokenOf(phone)) as string)).toEqual(target);
    });

    test.each<[string, unknown[]]>([
      ["reply()", []],
      ["reply(null)", [null]],
      ['reply("x")', ["x"]],
    ])("jawaban aneh %s: tidak crash dan push tetap terkirim", async (_name, answer) => {
      const { b, control, say } = await chat();
      const own = await subscribe(b);
      await connect(b, answer);
      await say();
      await arrived(control);
      await arrived(own);
      expect(unhandled).not.toHaveBeenCalled();
    });

    test("tidak pernah menjawab: dianggap tidak terlihat setelah 5 detik", async () => {
      const { b, control, say } = await chat();
      const own = await subscribe(b);
      await connect(b);
      const start = Date.now();
      await say();
      await arrived(control);
      expect(sentTo(own)).toHaveLength(0);
      await arrived(own, 8000);
      expect(Date.now() - start).toBeGreaterThanOrEqual(4900);
    }, 15_000);
  });
});
