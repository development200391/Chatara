import { type ErrorBody, type ErrorCode, idSchema } from "@chatara/shared";
import type { FastifyBaseLogger, FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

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

export const idParamsSchema = z.object({ id: idSchema });

interface Failure {
  status: number;
  body: ErrorBody;
}

/** Bentuk jawaban gagal untuk REST dan Socket.IO. Kesalahan yang tidak terduga dicatat di log. */
export function toFailure(error: unknown, log: FastifyBaseLogger): Failure {
  if (error instanceof ApiError) {
    const { status, code, message, retryAfter } = error;
    return { status, body: { error: code, message, ...(retryAfter && { retryAfter }) } };
  }

  // Penolakan dari Fastify sendiri, contohnya JSON yang rusak.
  const { statusCode, message } = error as Partial<FastifyError>;
  if (statusCode && statusCode < 500) {
    return {
      status: statusCode,
      body: { error: "invalid_request", message: message ?? "Permintaan tidak valid." },
    };
  }

  log.error(error);
  return { status: 500, body: { error: "internal", message: "Terjadi kesalahan di server." } };
}

export function handleError(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  const { status, body } = toFailure(error, request.log);
  if (body.retryAfter) reply.header("retry-after", body.retryAfter);
  return reply.code(status).send(body);
}
