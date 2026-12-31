import { type Calls, endCall } from "@chatara/client-core";
import { api } from "../api.ts";
import { API_URL } from "../config.ts";

/** Kosong selama aplikasinya ditutup. Notifikasinya tetap bisa ditekan. */
let live: Calls | undefined;

export const liveCalls = () => live;

export function setLiveCalls(calls: Calls | undefined) {
  live = calls;
}

/** Menolak atau menutup panggilan, juga kalau aplikasinya belum tersambung ke server. */
export async function endHere(id: string) {
  if (live?.current()?.id === id) live.hangUp();
  else await endCall({ url: API_URL, api: api.chat, id });
}
