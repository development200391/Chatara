import type { Redis } from "ioredis";

// Satu skrip, supaya hitungan tidak pernah tersimpan tanpa batas waktu.
const HIT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[2]) end
if count <= tonumber(ARGV[1]) then return 0 end
return math.max(redis.call("TTL", KEYS[1]), 1)
`;

export interface RateLimit {
  key: string;
  max: number;
  windowSeconds: number;
}

/** Mencatat satu percobaan. Hasilnya 0 kalau masih boleh, atau sisa detik sampai boleh lagi. */
export async function hit(redis: Redis, { key, max, windowSeconds }: RateLimit): Promise<number> {
  return (await redis.eval(HIT, 1, key, max, windowSeconds)) as number;
}
