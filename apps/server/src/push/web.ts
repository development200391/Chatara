import { sendNotification, setVapidDetails, WebPushError } from "web-push";
import { type SendPush, ttlOf } from "./send.ts";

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

export function createWebPush({ subject, publicKey, privateKey }: VapidKeys): SendPush<"web"> {
  // Gagal di sini kalau kuncinya salah, jadi ketahuan saat server dinyalakan.
  setVapidDetails(subject, publicKey, privateKey);

  return async ({ endpoint, keys }, notice) => {
    // Browser mewajibkan setiap push menampilkan notifikasi, jadi tidak bisa untuk menghentikan.
    if (notice.call?.state === "over") return "sent";
    try {
      await sendNotification({ endpoint, keys }, JSON.stringify(notice), {
        TTL: ttlOf(notice),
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
