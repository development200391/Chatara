import { createHash } from "node:crypto";

/** UUID (versi 7) tetap untuk nama pendek, karena event dari server diperiksa bentuknya. */
export function uid(name: string): string {
  const hex = createHash("sha256").update(name).digest("hex");
  const part = (from: number, length: number) => hex.slice(from, from + length);
  return `${part(0, 8)}-${part(8, 4)}-7${part(12, 3)}-8${part(15, 3)}-${part(18, 12)}`;
}
