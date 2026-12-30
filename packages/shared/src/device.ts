import { z } from "zod";

export const platformSchema = z.enum(["android", "web", "desktop"]);

export const deviceSchema = z.object({
  id: z.uuid(),
  platform: platformSchema,
  name: z.string(),
  lastSeenAt: z.iso.datetime(),
  /** Perangkat yang sedang dipakai untuk melihat daftar ini. */
  current: z.boolean(),
});

export const deviceListSchema = z.array(deviceSchema);

export type Platform = z.infer<typeof platformSchema>;
export type Device = z.infer<typeof deviceSchema>;
