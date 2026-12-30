import type { PushNotice, PushTarget } from "@chatara/shared";

/** Notifikasi yang tidak sampai selama ini dibuang. */
export const TTL_SECONDS = 3 * 24 * 60 * 60;

type Type = PushTarget["type"];

/** `gone` berarti alamatnya sudah tidak berlaku dan tidak perlu dicoba lagi. */
export type SendPush<T extends Type = Type> = (
  target: Extract<PushTarget, { type: T }>,
  notice: PushNotice,
) => Promise<"sent" | "gone">;

/** Jenis notifikasi yang kuncinya sudah diatur di server ini. */
export interface PushSenders {
  web?: { key: string; send: SendPush<"web"> } | undefined;
  android?: SendPush<"android"> | undefined;
}
