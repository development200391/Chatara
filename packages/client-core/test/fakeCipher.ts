import type { Cipher } from "../src/cipher.ts";
import type { LocalMessage } from "../src/store.ts";

type AnyMessage = Omit<LocalMessage, "seq" | "status">;

/** "Penguncian" tiruan tanpa kriptografi: isinya hanya dibungkus. */
export const wrap = (payload: string) => JSON.stringify({ locked: payload });
export const unwrap = (payload: string): string => JSON.parse(payload).locked;
/** Seperti yang asli: isi yang bukan hasil penguncian tidak bisa dibuka. */
const isWrapped = (payload: string) => payload.startsWith('{"locked":');

/** `roster` mengambil versi daftar perangkat yang sekarang ada di server. */
export function fakeCipher(roster: () => string) {
  let known: string | undefined;
  const state = {
    /** Pesan yang "kuncinya belum sampai". */
    isMissing: (_message: AnyMessage) => false,
    /** Dilempar sekali oleh `seal` untuk tiap isinya. */
    failures: [] as Error[],
    sealed: 0,
    forgotten: [] as string[],
    members: [] as string[][],
    received: 0,
  };
  const cipher: Cipher = {
    async seal(message, memberIds) {
      const failure = state.failures.shift();
      if (failure) throw failure;
      state.sealed++;
      state.members.push(memberIds);
      known ??= roster();
      return { enc: 1, payload: wrap(message.payload), roster: known };
    },
    async open(messages) {
      return messages.map((message) => {
        const { enc, payload, kind } = message;
        if (payload === "" && kind !== "delete") return { ...message, enc: 0 };
        // Seperti yang asli: hanya catatan dari server sendiri yang boleh tidak terkunci.
        if (enc === 0) return ["system", "call"].includes(kind) ? message : { ...message, enc: 1 };
        if (state.isMissing(message) || !isWrapped(payload)) return message;
        return { ...message, enc: 0, payload: unwrap(payload) };
      });
    },
    forgetRoster(conversationId) {
      state.forgotten.push(conversationId);
      known = undefined;
    },
    async receiveKeys() {
      state.received++;
    },
    async saveBackups() {},
    async securityCode() {
      return undefined;
    },
    searchAgain() {},
  };
  return { cipher, state };
}
