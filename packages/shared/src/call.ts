import { z } from "zod";
import { errorSchema } from "./error.ts";
import { clientIdSchema, idSchema } from "./id.ts";

/** Dering berhenti sendiri setelah ini. */
export const RING_SECONDS = 45;

export const callKindSchema = z.enum(["voice", "video"]);

export const startCallSchema = z.object({
  /** Dibuat di perangkat penelepon. */
  id: clientIdSchema,
  /** Chat 1-on-1 dengan yang ditelepon. */
  conversationId: idSchema,
  kind: callKindSchema,
});

/** Pesan antara dua perangkat yang sedang menelepon. Isinya tidak dibaca server. */
export const callSignalSchema = z.object({
  callId: idSchema,
  data: z.string().min(1).max(65_536),
});

/** Bentuknya sama dengan `RTCIceServer` di browser. */
export const iceServerSchema = z.object({
  urls: z.array(z.string()),
  username: z.string(),
  credential: z.string(),
});

export const callReplySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), iceServers: z.array(iceServerSchema) }),
  errorSchema.extend({ ok: z.literal(false) }),
]);

/** `missed` juga untuk yang dibatalkan penelepon sebelum diangkat. */
export const callOutcomeSchema = z.enum(["answered", "missed", "declined", "busy"]);

/** Isi pesan berjenis `call`. Ditulis oleh server, dan pengirimnya adalah yang menelepon. */
export const callRecordSchema = z.object({
  /** ID panggilannya, supaya perangkat yang masih berdering tahu mana yang harus berhenti. */
  id: idSchema,
  kind: callKindSchema,
  outcome: callOutcomeSchema,
  /** Lamanya sejak diangkat. */
  seconds: z.number().int().min(0),
});

export const incomingCallSchema = startCallSchema.extend({ callerId: idSchema });
export const callEndSchema = z.object({ callId: idSchema, outcome: callOutcomeSchema });

export type CallKind = z.infer<typeof callKindSchema>;
export type StartCall = z.infer<typeof startCallSchema>;
export type CallSignal = z.infer<typeof callSignalSchema>;
export type IceServer = z.infer<typeof iceServerSchema>;
export type CallReply = z.infer<typeof callReplySchema>;
export type CallOutcome = z.infer<typeof callOutcomeSchema>;
export type CallRecord = z.infer<typeof callRecordSchema>;
export type IncomingCall = z.infer<typeof incomingCallSchema>;
export type CallEnd = z.infer<typeof callEndSchema>;
