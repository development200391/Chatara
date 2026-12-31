import { type CallKind, type CallRecord, callRecordSchema } from "@chatara/shared";
import { formatDuration } from "./file.ts";
import type { LocalMessage } from "./store.ts";

export const callNames: Record<CallKind, string> = {
  voice: "Panggilan suara",
  video: "Panggilan video",
};

function parseRecord(payload: string): CallRecord | undefined {
  try {
    return callRecordSchema.parse(JSON.parse(payload));
  } catch {
    return undefined;
  }
}

/** Dari sisi yang ditelepon. Yang ditolak bukan tak terjawab, karena sudah dilihatnya. */
export function isMissedCall({ kind, payload }: Pick<LocalMessage, "kind" | "payload">) {
  const outcome = kind === "call" ? parseRecord(payload)?.outcome : undefined;
  return outcome === "missed" || outcome === "busy";
}

/** Isi pesan `call`, contoh "Panggilan suara, 3:15". `undefined` kalau tidak dikenali. */
export function callRecordOf(
  { payload, senderId }: Pick<LocalMessage, "payload" | "senderId">,
  ownId: string,
) {
  const record = parseRecord(payload);
  if (!record) return undefined;
  const { kind, outcome, seconds } = record;
  const name = callNames[kind];
  const isMissed = senderId !== ownId && (outcome === "missed" || outcome === "busy");
  const text = {
    answered: `${name}, ${formatDuration(seconds)}`,
    declined: `${name} ditolak`,
    missed: isMissed ? `${name} tak terjawab` : `${name} tidak dijawab`,
    busy: isMissed ? `${name} tak terjawab` : `${name}, sedang sibuk`,
  }[outcome];
  return { kind, text, isMissed };
}
