let lastTime = 0;

/**
 * UUIDv7 untuk pesan baru. Selalu lebih besar dari yang dibuat sebelumnya,
 * jadi antrean kirim cukup diurutkan dari ID-nya.
 */
export function createId(now = Date.now()): string {
  lastTime = Math.max(now, lastTime + 1);
  const time = lastTime.toString(16).padStart(12, "0");
  const random = Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte, index) => {
    // Penanda versi 7 dan varian, sesuai RFC 9562.
    if (index === 0) return (byte & 0x0f) | 0x70;
    if (index === 2) return (byte & 0x3f) | 0x80;
    return byte;
  });
  const hex = time + random.map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
