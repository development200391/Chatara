import type { z } from "zod";

/** PostgreSQL tidak bisa menyimpan karakter NUL, jadi ditolak sejak awal. */
export const withoutNull = <T extends z.ZodType<string>>(schema: T) =>
  schema.refine((text) => !text.includes("\0"));
