const time = new Intl.DateTimeFormat("id", { hour: "2-digit", minute: "2-digit" });
const shortDate = new Intl.DateTimeFormat("id", { day: "numeric", month: "short" });
const longDate = new Intl.DateTimeFormat("id", { day: "numeric", month: "long", year: "numeric" });

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(date: Date, now: Date) {
  const midnight = (value: Date) => new Date(value).setHours(0, 0, 0, 0);
  return Math.round((midnight(now) - midnight(date)) / DAY_MS);
}

export const formatTime = (value: string) => time.format(new Date(value));

/** Pemisah hari di layar chat. */
export function formatDay(value: string, now = new Date()): string {
  const date = new Date(value);
  const days = daysAgo(date, now);
  if (days === 0) return "Hari ini";
  if (days === 1) return "Kemarin";
  return longDate.format(date);
}

/** Jam untuk hari ini, tanggal untuk hari lain. Dipakai di daftar chat. */
export function formatShort(value: string, now = new Date()): string {
  const date = new Date(value);
  const days = daysAgo(date, now);
  if (days === 0) return time.format(date);
  if (days === 1) return "Kemarin";
  return shortDate.format(date);
}
