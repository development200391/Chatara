import { describe, expect, test, vi } from "vitest";
import { sendNotification, setVapidDetails, WebPushError } from "web-push";
import { createWebPush, isPushService } from "../src/push/web.ts";

// Hanya pengirimannya yang ditiru, supaya tidak ada yang keluar ke jaringan.
vi.mock("web-push", async (original) => ({
  ...(await original<typeof import("web-push")>()),
  sendNotification: vi.fn(),
  setVapidDetails: vi.fn(),
}));

const keys = { publicKey: "publik", privateKey: "rahasia", subject: "mailto:tes@example.com" };
const target = {
  type: "web" as const,
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  keys: { p256dh: "A".repeat(87), auth: "A".repeat(22) },
};
const notice = { conversationId: "0190a1b2-c3d4-7e5f-8a6b-0123456789ab", title: "Budi" };
const refused = (status: number) => new WebPushError("ditolak", status, {}, "", target.endpoint);

describe("isPushService", () => {
  test.each([
    "fcm.googleapis.com",
    "jmt17.google.com",
    "updates.push.services.mozilla.com",
    "web.push.apple.com",
    "wns2-sg2p.notify.windows.com",
  ])("menerima %s", (host) => {
    expect(isPushService(`https://${host}/abc`)).toBe(true);
  });

  test.each([
    "https://fcm.googleapis.com.contoh.com/",
    "https://contoh.com/fcm.googleapis.com",
    "https://fcm.googleapis.com@contoh.com/",
    "https://contoh.com\\@fcm.googleapis.com/",
    "https://xfcm.googleapis.com/",
    "https://push.apple.com.contoh.com/",
    "https://contohpush.apple.com/",
    "https://127.0.0.1/",
    "https://192.168.1.1/",
    "https://169.254.169.254/",
    "https://[::1]/",
    "https://localhost/",
  ])("menolak %s", (endpoint) => {
    expect(isPushService(endpoint)).toBe(false);
  });
});

describe("createWebPush", () => {
  test("memasang kunci, lalu mengirim isi dengan topic per chat", async () => {
    const send = createWebPush(keys);
    expect(setVapidDetails).toHaveBeenCalledWith(keys.subject, keys.publicKey, keys.privateKey);
    await expect(send(target, notice)).resolves.toBe("sent");
    expect(sendNotification).toHaveBeenLastCalledWith(
      { endpoint: target.endpoint, keys: target.keys },
      JSON.stringify(notice),
      expect.objectContaining({ topic: "0190a1b2c3d47e5f8a6b0123456789ab" }),
    );
  });

  test("404 dan 410 berarti gone; kesalahan lain dilempar", async () => {
    const send = createWebPush(keys);
    for (const status of [404, 410]) {
      vi.mocked(sendNotification).mockRejectedValueOnce(refused(status));
      await expect(send(target, notice)).resolves.toBe("gone");
    }
    vi.mocked(sendNotification).mockRejectedValueOnce(refused(500));
    await expect(send(target, notice)).rejects.toThrow("ditolak");
  });

  test("kunci yang salah ketahuan saat dibuat", async () => {
    const real = await vi.importActual<typeof import("web-push")>("web-push");
    vi.mocked(setVapidDetails).mockImplementationOnce(real.setVapidDetails);
    expect(() => createWebPush(keys)).toThrow();
  });
});

describe("createWebPush untuk panggilan", () => {
  const callNotice = (state: "ringing" | "missed" | "over") => ({
    ...notice,
    call: { id: notice.conversationId, kind: "voice" as const, state },
  });

  test("over tidak dikirim", async () => {
    vi.mocked(sendNotification).mockClear();
    await expect(createWebPush(keys)(target, callNotice("over"))).resolves.toBe("sent");
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test.each([
    ["ringing", 45],
    ["missed", 3 * 24 * 60 * 60],
  ] as const)("%s disimpan paling lama %i detik", async (state, ttl) => {
    await createWebPush(keys)(target, callNotice(state));
    expect(sendNotification).toHaveBeenLastCalledWith(
      expect.anything(),
      JSON.stringify(callNotice(state)),
      expect.objectContaining({ TTL: ttl, urgency: "high" }),
    );
  });
});
