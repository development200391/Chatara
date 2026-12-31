import { DrizzleQueryError } from "drizzle-orm";
import type { FastifyServerOptions } from "fastify";

/** Level `error` di Pino. */
const ERROR_LEVEL = 50;

/**
 * Kesalahan yang aman dicatat. Kesalahan dari database memuat isi permintaannya, yang bisa berupa
 * nomor HP dan token, jadi bagian itu tidak ikut.
 */
export function describeError(error: Error) {
  const isQuery = error instanceof DrizzleQueryError;
  const { name, message, code } = ((isQuery && error.cause) || error) as Error & { code?: string };
  // Baris-baris pertama `stack` mengulang isi pesannya.
  const frames = error.stack?.split("\n").filter((line) => /^\s+at /.test(line));
  return {
    type: name,
    message,
    ...(code && { code }),
    ...(isQuery && { query: error.query }),
    stack: frames?.join("\n") ?? "",
  };
}

const errorIn = (input: unknown) =>
  [input, (input as { err?: unknown } | undefined)?.err].find((each) => each instanceof Error);

/** Log tanpa alamat IP pengguna. `onError` dipanggil untuk setiap kesalahan yang dicatat. */
export const createLogger = (
  onError?: (error: Error) => void,
): NonNullable<FastifyServerOptions["logger"]> => ({
  serializers: {
    req: ({ method, url }) => ({ method, url }),
    err: describeError,
  },
  hooks: {
    logMethod(args, log, level) {
      const error = errorIn(args[0]);
      if (error && level >= ERROR_LEVEL) onError?.(error);
      // Tanpa ini, Pino memakai pesan aslinya, yang memuat isi permintaan ke database.
      const isRaw = error && (args[1] === undefined || args[1] === error.message);
      log.apply(this, isRaw ? [args[0], describeError(error).message] : args);
    },
  },
});
