import { z } from "zod";

export const serviceStatusSchema = z.enum(["ok", "down"]);

export const healthSchema = z.object({
  /** "ok" kalau semua layanan jalan, "degraded" kalau ada yang mati. */
  status: z.enum(["ok", "degraded"]),
  version: z.string(),
  time: z.iso.datetime(),
  services: z.object({
    database: serviceStatusSchema,
    redis: serviceStatusSchema,
  }),
});

export type ServiceStatus = z.infer<typeof serviceStatusSchema>;
export type Health = z.infer<typeof healthSchema>;
