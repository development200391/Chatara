import type { ErrorBody, ErrorCode } from "@chatara/shared";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";

/** Kegagalan yang memang ingin diberitahukan ke pengguna. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly retryAfter: number | undefined;

  constructor(status: number, code: ErrorCode, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Memeriksa data dari luar. Yang tidak cocok dengan skemanya dijawab 400. */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;

  const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  throw new ApiError(
    400,
    "invalid_request",
    `Data tidak valid: ${names.filter(Boolean).join(", ") || "isi permintaan"}.`,
  );
}

export function handleError(
  error: FastifyError | ApiError,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof ApiError) {
    const { status, code, message, retryAfter } = error;
    if (retryAfter !== undefined) reply.header("retry-after", retryAfter);
    return reply.code(status).send({ error: code, message, retryAfter } satisfies ErrorBody);
  }

  // Penolakan dari Fastify sendiri, contohnya JSON yang rusak.
  if (error.statusCode && error.statusCode < 500) {
    return reply
      .code(error.statusCode)
      .send({ error: "invalid_request", message: error.message } satisfies ErrorBody);
  }

  request.log.error(error);
  return reply
    .code(500)
    .send({ error: "internal", message: "Terjadi kesalahan di server." } satisfies ErrorBody);
}
