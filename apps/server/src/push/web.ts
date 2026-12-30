import type { PushNotice, PushTarget } from "@chatara/shared";
import { sendNotification, setVapidDetails, WebPushError } from "web-push";

const DAY = 24 * 60 * 60;

/**
 * Layanan push milik browser. Alamat langganan datang dari pengguna, jadi tanpa daftar ini
 * server bisa disuruh menghubungi alamat mana pun, termasuk yang ada di jaringan dalam.
 */
const PUSH_HOSTS =
  /^(fcm\.googleapis\.com|jmt17\.google\.com|[\w.-]+\.push\.services\.mozilla\.com|[\w.-]+\.notify\.windows\.com|[\w.-]+\.push\.apple\.com)$/;

export const isPushService = (endpoint: string) => PUSH_HOSTS.test(new URL(endpoint).hostname);

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** Alamat web atau `mailto:` yang bisa dihubungi layanan push. */
  subject: string;
}

/** `gone` berarti langganannya sudah dicabut dan tidak perlu dicoba lagi. */
export type SendPush = (target: PushTarget, notice: PushNotice) => Promise<"sent" | "gone">;

export function createWebPush({ subject, publicKey, privateKey }: VapidKeys): SendPush {
  // Gagal di sini kalau kuncinya salah, jadi ketahuan saat server dinyalakan.
  setVapidDetails(subject, publicKey, privateKey);

  return async ({ endpoint, keys }, notice) => {
    try {
      await sendNotification({ endpoint, keys }, JSON.stringify(notice), {
        TTL: 3 * DAY,
        urgency: "high",
        // Selama perangkatnya mati, cukup notifikasi terakhir dari setiap chat yang disimpan.
        topic: notice.conversationId.replaceAll("-", ""),
        timeout: 10_000,
      });
      return "sent";
    } catch (error) {
      if (error instanceof WebPushError && [404, 410].includes(error.statusCode)) return "gone";
      throw error;
    }
  };
}
