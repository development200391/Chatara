import { createHmac } from "node:crypto";
import type { IceServer } from "@chatara/shared";

/** Cukup untuk panggilan yang sangat lama. */
const VALID_SECONDS = 12 * 60 * 60;

export interface TurnOptions {
  /** Contohnya `turn:turn.contoh.id:3478`. */
  urls: string[];
  /** Sama dengan `static-auth-secret` di coturn. */
  secret: string;
}

/** Izin sementara untuk memakai server TURN. Tanpa server TURN, daftarnya kosong. */
export function iceServersFor(userId: string, turn: TurnOptions | undefined): IceServer[] {
  if (!turn) return [];
  const username = `${Math.floor(Date.now() / 1000) + VALID_SECONDS}:${userId}`;
  const credential = createHmac("sha1", turn.secret).update(username).digest("base64");
  return [{ urls: turn.urls, username, credential }];
}
