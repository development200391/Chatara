const units: [string, number][] = [
  ["hari", 24 * 60 * 60],
  ["jam", 60 * 60],
  ["menit", 60],
];

/** Contoh: "baru saja", "5 menit yang lalu", "kemarin". */
export function timeAgo(time: string, now = Date.now()): string {
  const seconds = (now - Date.parse(time)) / 1000;
  const unit = units.find(([, size]) => seconds >= size);
  if (!unit) return "baru saja";
  const count = Math.floor(seconds / unit[1]);
  return unit[0] === "hari" && count === 1 ? "kemarin" : `${count} ${unit[0]} yang lalu`;
}
