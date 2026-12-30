import type { DesktopBridge } from "@chatara/shared";

/** Hanya ada di aplikasi desktop. */
export const { desktop } = globalThis as { desktop?: DesktopBridge };
