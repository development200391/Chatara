import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAndroidPush } from "../src/push/android.ts";

const folder = mkdtempSync(join(tmpdir(), "chatara-fcm-"));
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const credentials = {
  project_id: "proyek-tes",
  client_email: "tes@proyek-tes.iam.gserviceaccount.com",
  private_key: privateKey,
};
const fileOf = (content: string) => {
  const file = join(folder, "akun.json");
  writeFileSync(file, content);
  return file;
};
const create = () => createAndroidPush(fileOf(JSON.stringify(credentials)));

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const target = { type: "android" as const, token: "token-perangkat:APA91b-rahasia" };
const notice = { conversationId: "0190a1b2-c3d4-7e5f-8a6b-0123456789ab", title: "Budi" };

const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let issued = 0;
let tokenStatus = 200;
let answer = () => json({ name: "pesan" });
const tokenRequests = () => request.mock.calls.filter(([url]) => url === TOKEN_URL);
const sentRequests = () => request.mock.calls.filter(([url]) => url !== TOKEN_URL);
const bearerOf = (init: RequestInit) => (init.headers as Record<string, string>).authorization;

beforeEach(() => {
  issued = 0;
  tokenStatus = 200;
  answer = () => json({ name: "pesan" });
  request.mockReset();
  request.mockImplementation(async (url) => {
    if (url !== TOKEN_URL) return answer();
    if (tokenStatus !== 200) return json({}, tokenStatus);
    issued += 1;
    return json({ access_token: `akses-${issued}`, expires_in: 3600 });
  });
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("createAndroidPush", () => {
  test("mengirim pesan data saja ke proyeknya dengan prioritas tinggi", async () => {
    const send = await create();
    await expect(send(target, notice)).resolves.toBe("sent");

    const [url, init] = sentRequests()[0] ?? [];
    expect(url).toBe("https://fcm.googleapis.com/v1/projects/proyek-tes/messages:send");
    expect(bearerOf(init as RequestInit)).toBe("Bearer akses-1");
    const { message } = JSON.parse(init?.body as string);
    expect(message).not.toHaveProperty("notification");
    expect(message).toMatchObject({
      token: target.token,
      data: {
        conversationId: notice.conversationId,
        title: "Budi",
        tag: notice.conversationId,
        channelId: "chat",
      },
      android: { priority: "HIGH" },
    });
  });

  test.each(["ringing", "over"] as const)(
    "%s: data panggilan, TTL selama dering",
    async (state) => {
      const send = await create();
      await send(target, { ...notice, call: { id: "panggilan", kind: "video", state } });
      const { message } = JSON.parse(sentRequests()[0]?.[1].body as string);
      expect(message.data).toStrictEqual({
        conversationId: notice.conversationId,
        title: "Budi",
        callId: "panggilan",
        callKind: "video",
        callState: state,
      });
      expect(message.android).toEqual({ priority: "HIGH", ttl: "45s" });
    },
  );

  test("missed: notifikasi chat biasa dengan keterangan panggilan", async () => {
    const send = await create();
    await send(target, { ...notice, call: { id: "panggilan", kind: "voice", state: "missed" } });
    const { message } = JSON.parse(sentRequests()[0]?.[1].body as string);
    expect(message.data).toStrictEqual({
      conversationId: notice.conversationId,
      title: "Budi",
      message: "Panggilan tak terjawab",
      tag: notice.conversationId,
      channelId: "chat",
      callId: "panggilan",
      callState: "missed",
    });
    expect(message.android).toEqual({ priority: "HIGH", ttl: "259200s" });
  });

  test("token akses diminta sekali, lalu diminta lagi setelah hampir habis", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const send = await create();
    await Promise.all([send(target, notice), send(target, notice), send(target, notice)]);
    expect(tokenRequests()).toHaveLength(1);

    vi.setSystemTime(start + 54 * 60_000);
    await send(target, notice);
    expect(tokenRequests()).toHaveLength(1);

    vi.setSystemTime(start + 56 * 60_000);
    await send(target, notice);
    expect(tokenRequests()).toHaveLength(2);
    expect(bearerOf(sentRequests().at(-1)?.[1] as RequestInit)).toBe("Bearer akses-2");
  });

  test("permintaan token yang gagal dicoba lagi pada pengiriman berikutnya", async () => {
    const send = await create();
    tokenStatus = 503;
    await expect(send(target, notice)).rejects.toThrow("token akses");
    expect(sentRequests()).toHaveLength(0);

    tokenStatus = 200;
    await expect(send(target, notice)).resolves.toBe("sent");
    expect(tokenRequests()).toHaveLength(2);
  });

  test.each(["UNREGISTERED", "SENDER_ID_MISMATCH"])("jawaban %s berarti gone", async (code) => {
    const send = await create();
    answer = () => json({ error: { details: [{ errorCode: code }] } }, 404);
    await expect(send(target, notice)).resolves.toBe("gone");
  });

  test("kesalahan lain dilempar tanpa token perangkat di pesannya", async () => {
    const send = await create();
    answer = () => json({ error: { message: `gagal untuk ${target.token}` } }, 500);
    const error = await send(target, notice).catch((reason: Error) => reason);
    expect(error).toMatchObject({ statusCode: 500 });
    expect((error as Error).message).not.toContain(target.token);
  });

  test.each([
    "bukan json",
    "{}",
    JSON.stringify({ ...credentials, project_id: "../lain" }),
    JSON.stringify({ ...credentials, private_key: "bukan kunci" }),
  ])("berkas yang salah ketahuan saat dibuat (%#)", async (content) => {
    await expect(createAndroidPush(fileOf(content))).rejects.toThrow();
  });
});
