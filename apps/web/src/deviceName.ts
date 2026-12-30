// Urutannya penting: aplikasi desktop memakai Electron, yang menyebut dirinya Chrome juga. Edge dan
// Opera begitu juga, dan Chrome menyebut dirinya Safari.
const browsers: [RegExp, string][] = [
  [/Electron/, "Chatara"],
  [/Edg/, "Edge"],
  [/OPR/, "Opera"],
  [/Firefox|FxiOS/, "Firefox"],
  [/Chrome|CriOS/, "Chrome"],
  [/Safari/, "Safari"],
];

const systems: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/Mac OS X/, "Mac"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

const find = (list: [RegExp, string][], userAgent: string) =>
  list.find(([pattern]) => pattern.test(userAgent))?.[1];

/** Nama yang mudah dikenali di daftar perangkat, contoh "Chrome di Windows". */
export function deviceName(userAgent: string): string {
  const browser = find(browsers, userAgent) ?? "Browser";
  const system = find(systems, userAgent);
  return system ? `${browser} di ${system}` : browser;
}
