import type { Redis } from "ioredis";
import { ApiError } from "./errors.ts";

// Satu skrip, supaya hitungan tidak pernah tersimpan tanpa batas waktu.
const HIT = `
local count = redis.call("INCRBY", KEYS[1], ARGV[3])
if count == tonumber(ARGV[3]) then redis.call("EXPIRE", KEYS[1], ARGV[2]) end
if count <= tonumber(ARGV[1]) then return 0 end
-- Yang ditolak tidak menghabiskan jatah, jadi yang lebih kecil masih bisa lewat.
redis.call("DECRBY", KEYS[1], ARGV[3])
return math.max(redis.call("TTL", KEYS[1]), 1)
`;

export interface RateLimit {
  key: string;
  max: number;
  windowSeconds: number;
  /** Bagian dari `max` yang dihabiskan percobaan ini. */
  cost?: number;
}

/** Mencatat satu percobaan. Hasilnya 0 kalau masih boleh, atau sisa detik sampai boleh lagi. */
async function hit(
  redis: Redis,
  { key, max, windowSeconds, cost = 1 }: RateLimit,
): Promise<number> {
  return (await redis.eval(HIT, 1, key, max, windowSeconds, cost)) as number;
}

function formatWait(seconds: number) {
  if (seconds <= 90) return `${seconds} detik`;
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 90 ? `${minutes} menit` : `${Math.ceil(minutes / 60)} jam`;
}

/** `action` mengisi pesan "Terlalu sering ...". */
export async function enforceLimits(redis: Redis, action: string, limits: RateLimit[]) {
  for (const limit of limits) {
    const retryAfter = await hit(redis, limit);
    if (retryAfter > 0) {
      throw new ApiError(
        429,
        "rate_limited",
        `Terlalu sering ${action}. Coba lagi dalam ${formatWait(retryAfter)}.`,
        retryAfter,
      );
    }
  }
}
