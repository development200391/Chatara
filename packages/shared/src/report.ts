import { z } from "zod";
import { idSchema } from "./id.ts";

export const reportReasonSchema = z.enum(["spam", "scam", "harassment", "other"]);

export const newReportSchema = z.object({ userId: idSchema, reason: reportReasonSchema });

export type ReportReason = z.infer<typeof reportReasonSchema>;
export type NewReport = z.infer<typeof newReportSchema>;
