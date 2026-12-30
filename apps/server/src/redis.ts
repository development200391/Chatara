import { Redis } from "ioredis";

export function createRedis(url: string, onError?: (error: Error) => void) {
  const redis = new Redis(url, {
    // Kalau Redis mati, perintah langsung gagal dan tidak menumpuk di antrean.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5000),
  });

  // ioredis mengirim error di setiap percobaan sambung ulang, jadi cukup dicatat sekali.
  let reported = false;
  redis.on("ready", () => {
    reported = false;
  });
  redis.on("error", (error) => {
    if (reported) return;
    reported = true;
    onError?.(error);
  });

  return redis;
}
