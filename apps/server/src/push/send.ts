import { type PushNotice, type PushTarget, RING_SECONDS } from "@chatara/shared";

const TTL_SECONDS = 3 * 24 * 60 * 60;

/** Notifikasi yang tidak sampai selama ini dibuang. Dering yang terlambat tidak ada gunanya. */
export const ttlOf = ({ call }: PushNotice) =>
  call && call.state !== "missed" ? RING_SECONDS : TTL_SECONDS;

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
