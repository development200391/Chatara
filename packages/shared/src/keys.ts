import { z } from "zod";
import { idSchema } from "./id.ts";

/** Kunci 32 byte dan tanda tangan 64 byte, dalam base64 tanpa "=". */
export const publicKeySchema = z.string().regex(/^[A-Za-z0-9+/]{43}$/);
const signatureSchema = z.string().regex(/^[A-Za-z0-9+/]{86}$/);

/** Paling banyak yang diingat satu perangkat. */
export const PREKEY_MAX = 50;
/** Jumlah perangkat dalam satu permintaan. */
export const KEYS_AT_ONCE = 200;

/** Kunci sekali pakai, dengan tanda tangan perangkat yang membuatnya. */
export const prekeySchema = z.object({ key: publicKeySchema, signature: signatureSchema });

const deviceKeysSchema = z.object({
  identityKey: publicKeySchema,
  signingKey: publicKeySchema,
  /** Tanda tangan kunci akun, bahwa perangkat ini memang milik orang itu. */
  certificate: signatureSchema,
});

export const registerKeysSchema = deviceKeysSchema.extend({
  /** Bagian publik dari kunci akun. */
  accountKey: publicKeySchema,
  /** Mengganti kunci akun yang lama. Semua perangkat lain dikeluarkan. */
  isReset: z.boolean().default(false),
});

export const addPrekeysSchema = z.object({
  prekeys: z.array(prekeySchema).max(PREKEY_MAX),
  /** Dipakai saat yang sekali pakai sudah habis. */
  fallback: prekeySchema.optional(),
});

/** Keadaan kunci di server, untuk perangkat yang bertanya. */
export const keyStatusSchema = z.object({
  deviceId: z.uuid(),
  /** `null` kalau orang ini belum pernah punya kunci akun. */
  accountKey: publicKeySchema.nullable(),
  /** Kunci identitas perangkat ini yang tercatat di server. */
  identityKey: publicKeySchema.nullable(),
  /** Sisa kunci sekali pakainya. */
  prekeyCount: z.number().int(),
});

export const keyOwnerSchema = z.object({ userId: z.uuid(), accountKey: publicKeySchema });
export const deviceIdentitySchema = deviceKeysSchema.extend({ deviceId: z.uuid() });

const isUnique = (values: string[]) => new Set(values).size === values.length;

/** Semua perangkat yang harus bisa membuka pesan di satu percakapan. */
export const rosterSchema = z
  .object({
    /** Berubah begitu ada perangkat yang masuk, keluar, atau berganti kunci. */
    version: z.string(),
    people: z.array(keyOwnerSchema.extend({ devices: z.array(deviceIdentitySchema) })),
  })
  // Orang yang sama dengan dua kunci berarti salah satunya bukan miliknya.
  .refine(({ people }) => isUnique(people.map(({ userId }) => userId)))
  .refine(({ people }) => {
    const devices = people.flatMap((person) => person.devices);
    return (
      isUnique(devices.map(({ deviceId }) => deviceId)) &&
      isUnique(devices.map(({ identityKey }) => identityKey))
    );
  });

const deviceIdsSchema = z.array(idSchema).min(1).max(KEYS_AT_ONCE);
export const claimPrekeysSchema = z.object({ deviceIds: deviceIdsSchema });
/** Perangkat yang belum menyiapkan kunci sama sekali tidak ikut. */
export const claimedPrekeysSchema = z.array(z.object({ deviceId: z.uuid(), prekey: prekeySchema }));

/** Pesan terkunci untuk satu perangkat. `type` 0 berarti pesan pembuka sesi. */
export const envelopeSchema = z.object({
  type: z.union([z.literal(0), z.literal(1)]),
  body: z.string().min(1).max(8192),
});

export const sendEnvelopesSchema = z.object({
  envelopes: z
    .array(envelopeSchema.extend({ deviceId: idSchema }))
    .min(1)
    .max(KEYS_AT_ONCE),
});

/** Kiriman untuk perangkat ini yang belum diambil, urut dari yang paling lama. */
export const inboxSchema = z.array(
  envelopeSchema.extend({
    id: z.uuid(),
    sender: keyOwnerSchema.extend(deviceIdentitySchema.shape),
  }),
);
export const clearInboxSchema = z.object({ ids: z.array(idSchema).min(1).max(KEYS_AT_ONCE) });

/** Menunjuk satu kunci percakapan: siapa pengirimnya, dan ID kuncinya. */
export const groupKeySchema = z.object({ senderId: idSchema, groupId: publicKeySchema });

/** Kunci percakapan yang dititipkan, terkunci dengan kunci akun pemiliknya. */
export const keyBackupSchema = groupKeySchema.extend({
  /** Pesan sebelum nomor ini tidak bisa dibuka dengannya. */
  firstIndex: z.number().int().min(0).max(2_147_483_647),
  body: z.string().min(1).max(1024),
});
export const saveBackupsSchema = z.object({
  backups: z.array(keyBackupSchema).min(1).max(KEYS_AT_ONCE),
});
export const findBackupsSchema = z.object({
  groups: z.array(groupKeySchema).min(1).max(KEYS_AT_ONCE),
});
export const keyBackupsSchema = z.array(keyBackupSchema);

/** Kunci akun untuk perangkat baru, terkunci untuk perangkat itu saja. */
export const sharedAccountSchema = z.object({
  /** Kunci identitas perangkat yang mengirimnya. */
  identityKey: publicKeySchema,
  message: envelopeSchema,
});

export type Prekey = z.infer<typeof prekeySchema>;
export type RegisterKeys = z.input<typeof registerKeysSchema>;
export type AddPrekeys = z.infer<typeof addPrekeysSchema>;
export type KeyStatus = z.infer<typeof keyStatusSchema>;
export type KeyOwner = z.infer<typeof keyOwnerSchema>;
export type DeviceIdentity = z.infer<typeof deviceIdentitySchema>;
export type Roster = z.infer<typeof rosterSchema>;
export type ClaimedPrekeys = z.infer<typeof claimedPrekeysSchema>;
export type Envelope = z.infer<typeof envelopeSchema>;
export type SendEnvelopes = z.infer<typeof sendEnvelopesSchema>;
export type InboxItem = z.infer<typeof inboxSchema>[number];
export type GroupKey = z.infer<typeof groupKeySchema>;
export type KeyBackup = z.infer<typeof keyBackupSchema>;
export type SharedAccount = z.infer<typeof sharedAccountSchema>;
