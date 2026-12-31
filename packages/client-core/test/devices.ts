import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createCrypto } from "@chatara/crypto";
import { loadCrypto } from "@chatara/crypto/web";
import {
  addPrekeysSchema,
  claimedPrekeysSchema,
  type Envelope,
  type InboxItem,
  inboxSchema,
  type KeyBackup,
  keyBackupsSchema,
  type Message,
  type Prekey,
  registerKeysSchema,
  rosterSchema,
  saveBackupsSchema,
  sendEnvelopesSchema,
} from "@chatara/shared";
import { expect } from "vitest";
import { ApiFailure } from "../src/api.ts";
import { createCipher } from "../src/cipher.ts";
import { createKeyring, createLock, type KeyStore } from "../src/keyring.ts";
import { packText, unpackText } from "../src/text.ts";

/** Perangkat dan server tiruan, dengan kripto sungguhan. */
const wasm = readFileSync(new URL("../../crypto/lib/crypto.wasm", import.meta.url));
const { run } = await loadCrypto(wasm);

export const deviceCrypto = () =>
  createCrypto(run, randomBytes(32).toString("base64").replace(/=+$/, ""));

export interface Registered {
  userId: string;
  accountKey: string;
  identityKey: string;
  signingKey: string;
  certificate: string;
  fallback?: Prekey;
  prekeys: Prekey[];
}

/** Meniru `apps/server/src/keys/keys.ts`. Isinya bisa diubah tes untuk berpura-pura jahat. */
export function fakeServer() {
  const state = {
    accounts: new Map<string, string>(),
    devices: new Map<string, Registered>(),
    conversations: new Map<string, Set<string>>(),
    inbox: new Map<string, InboxItem[]>(),
    backups: new Map<string, Map<string, KeyBackup>>(),
    /** Semua yang pernah dikirim klien, sebagai teks. */
    log: [] as string[],
    /** Kiriman yang pernah dititipkan, juga yang sudah diambil. */
    envelopes: [] as (Envelope & { from: string; to: string })[],
    /** `false`: kirimannya hilang di jalan. */
    delivers: (_from: string, _to: string): boolean => true,
  };
  const members = (conversationId: string) => {
    const found = state.conversations.get(conversationId);
    if (!found) throw new ApiFailure("not_found", "tidak ada");
    return found;
  };
  const identityOf = (deviceId: string, device: Registered) => {
    const { identityKey, signingKey, certificate } = device;
    return { deviceId, identityKey, signingKey, certificate };
  };

  function roster(conversationId: string) {
    const people = [...members(conversationId)].flatMap((userId) => {
      const accountKey = state.accounts.get(userId);
      if (!accountKey) return [];
      const devices = [...state.devices]
        .filter(([, each]) => each.userId === userId && each.accountKey === accountKey)
        .map(([deviceId, each]) => identityOf(deviceId, each));
      return [{ userId, accountKey, devices }];
    });
    const keys = people.flatMap(({ accountKey, devices }) =>
      devices.map(({ deviceId, identityKey }) => [accountKey, deviceId, identityKey].join(":")),
    );
    const version = createHash("sha256").update(keys.sort().join()).digest("base64url");
    return { version: version.slice(0, 22), people };
  }

  const memberDevices = (conversationId: string) =>
    new Set(roster(conversationId).people.flatMap((p) => p.devices.map((d) => d.deviceId)));

  function api(userId: string, deviceId: string) {
    const log = (value: unknown) => state.log.push(JSON.stringify(value));
    const backupsOf = () => {
      const found = state.backups.get(userId) ?? new Map<string, KeyBackup>();
      state.backups.set(userId, found);
      return found;
    };
    return {
      async getStatus() {
        const accountKey = state.accounts.get(userId) ?? null;
        const found = state.devices.get(deviceId);
        const device = found?.accountKey === accountKey ? found : undefined;
        return {
          deviceId,
          accountKey,
          identityKey: device?.identityKey ?? null,
          prekeyCount: device?.prekeys.length ?? 0,
        };
      },
      async register(input: Parameters<typeof registerKeysSchema.parse>[0]) {
        log(input);
        const { isReset, ...keys } = registerKeysSchema.parse(input);
        const known = state.accounts.get(userId);
        if (known && known !== keys.accountKey) {
          if (!isReset) throw new ApiFailure("conflict", "bentrok");
          for (const [id, each] of state.devices) {
            if (each.userId === userId && id !== deviceId) state.devices.delete(id);
          }
          state.backups.delete(userId);
        }
        state.accounts.set(userId, keys.accountKey);
        const old = state.devices.get(deviceId);
        const kept = old?.identityKey === keys.identityKey ? old : { prekeys: [] };
        state.devices.set(deviceId, { ...kept, ...keys, userId });
      },
      async addPrekeys(input: Parameters<typeof addPrekeysSchema.parse>[0]) {
        log(input);
        const { prekeys, fallback } = addPrekeysSchema.parse(input);
        const device = state.devices.get(deviceId);
        if (!device) throw new ApiFailure("conflict", "belum terdaftar");
        device.prekeys.push(...prekeys);
        if (fallback) device.fallback = fallback;
      },
      async getRoster(conversationId: string) {
        if (!members(conversationId).has(userId)) throw new ApiFailure("not_found", "tidak ada");
        return rosterSchema.parse(roster(conversationId));
      },
      async claimPrekeys(conversationId: string, deviceIds: string[]) {
        const known = memberDevices(conversationId);
        const claimed = deviceIds
          .filter((id) => known.has(id))
          .flatMap((id) => {
            const device = state.devices.get(id);
            const prekey = device?.prekeys.shift() ?? device?.fallback;
            return prekey ? [{ deviceId: id, prekey }] : [];
          });
        return claimedPrekeysSchema.parse(claimed);
      },
      async sendEnvelopes(conversationId: string, sent: (Envelope & { deviceId: string })[]) {
        log(sent);
        const { envelopes } = sendEnvelopesSchema.parse({ envelopes: sent });
        const known = memberDevices(conversationId);
        const own = state.devices.get(deviceId);
        if (!own || !known.has(deviceId)) throw new ApiFailure("conflict", "belum terdaftar");
        for (const { deviceId: to, type, body } of envelopes) {
          if (!known.has(to)) continue;
          state.envelopes.push({ type, body, from: deviceId, to });
          if (!state.delivers(deviceId, to)) continue;
          const sender = { userId, accountKey: own.accountKey, ...identityOf(deviceId, own) };
          const item = { id: crypto.randomUUID(), type, body, sender };
          state.inbox.set(to, [...(state.inbox.get(to) ?? []), item]);
        }
      },
      async getInbox() {
        return inboxSchema.parse((state.inbox.get(deviceId) ?? []).slice(0, 200));
      },
      async clearInbox(ids: string[]) {
        const rest = (state.inbox.get(deviceId) ?? []).filter((item) => !ids.includes(item.id));
        state.inbox.set(deviceId, rest);
      },
      async saveBackups(sent: KeyBackup[]) {
        log(sent);
        const saved = backupsOf();
        for (const each of saveBackupsSchema.parse({ backups: sent }).backups) {
          const name = `${each.senderId}:${each.groupId}`;
          const old = saved.get(name);
          if (!old || each.firstIndex < old.firstIndex) saved.set(name, each);
        }
      },
      async findBackups(groups: { senderId: string; groupId: string }[]) {
        const saved = backupsOf();
        return keyBackupsSchema.parse(
          groups.flatMap(
            ({ senderId, groupId }) => saved.get(`${senderId}:${groupId}`) ?? ([] as KeyBackup[]),
          ),
        );
      },
    };
  }

  const open = (...people: { userId: string }[]) => {
    const id = crypto.randomUUID();
    state.conversations.set(id, new Set(people.map((each) => each.userId)));
    return id;
  };

  return { state, api, roster, members, open };
}

export type Server = ReturnType<typeof fakeServer>;

export function memoryKeys() {
  const saved = new Map<string, string>();
  const store: KeyStore = {
    exclusive: createLock(),
    read: async (name) => saved.get(name),
    async write(entries) {
      for (const [name, value] of Object.entries(entries)) saved.set(name, value);
    },
  };
  return { saved, store };
}

/** Satu perangkat. `memory` dan `deviceId` diisi untuk membukanya lagi dengan kunci lain. */
export function makeDevice(
  server: Server,
  userId: string,
  { deviceId = crypto.randomUUID(), memory = memoryKeys() } = {},
) {
  const api = server.api(userId, deviceId);
  const run = deviceCrypto();
  const { store } = memory;
  const keyring = createKeyring({ userId, api, store, crypto: run });
  const cipher = createCipher({ userId, api, store, crypto: run, keyring });
  const identityKey = () => server.state.devices.get(deviceId)?.identityKey as string;
  return { userId, deviceId, memory, api, crypto: run, keyring, cipher, identityKey };
}

export type Device = ReturnType<typeof makeDevice>;

/** Orang baru dengan perangkat pertamanya. */
export async function person(server: Server) {
  const made = makeDevice(server, crypto.randomUUID());
  await made.keyring.sync();
  return made;
}

/** Perangkat lain milik orang yang sama, dibuka dengan kode pemulihan. */
export async function another(server: Server, first: Device) {
  const made = makeDevice(server, first.userId);
  await made.keyring.restore(await first.keyring.recoveryCode());
  return made;
}

export type Extra = Partial<Pick<Message, "kind" | "targetId">>;

export function draftOf(from: Device, conversationId: string, text: string, extra: Extra = {}) {
  return {
    id: crypto.randomUUID(),
    conversationId,
    senderId: from.userId,
    kind: "text",
    targetId: null,
    enc: 0,
    payload: extra.kind === "delete" ? "" : packText(text),
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

/** Seperti klien: kalau daftar perangkatnya sudah berubah, dikunci ulang. */
export async function send(
  server: Server,
  from: Device,
  conversationId: string,
  text: string,
  extra?: Extra,
): Promise<Message> {
  const draft = draftOf(from, conversationId, text, extra);
  const memberIds = [...server.members(conversationId)];
  let sealed = await from.cipher.seal(draft, memberIds);
  if (sealed.roster !== server.roster(conversationId).version) {
    from.cipher.forgetRoster(conversationId);
    sealed = await from.cipher.seal(draft, memberIds);
  }
  expect(sealed.roster).toBe(server.roster(conversationId).version);
  const { roster: _, ...wire } = sealed;
  server.state.log.push(JSON.stringify(wire));
  return { ...draft, ...wire, seq: 1 };
}

/** Menunggu pekerjaan yang tidak ditunggu `open`, yaitu meminta kunci. */
export const settled = (device: Device) => device.memory.store.exclusive(async () => {});

/** Teks yang terbaca, atau `null` kalau masih terkunci. */
export async function read(device: Device, ...messages: Message[]) {
  const opened = await device.cipher.open(messages);
  await settled(device);
  return opened.map(({ enc, payload }) => (enc === 0 ? (unpackText(payload) ?? payload) : null));
}

export const groupOf = ({ payload }: Message): string => JSON.parse(payload).group;
export const sentBy = (server: Server, device: Device) =>
  server.state.envelopes.filter(({ from }) => from === device.deviceId).length;
export const sentTo = (server: Server, device: Device) =>
  server.state.envelopes.filter(({ to }) => to === device.deviceId).length;

/** Dua orang dalam satu percakapan. */
export async function couple() {
  const server = fakeServer();
  const ani = await person(server);
  const budi = await person(server);
  const chat = server.open(ani, budi);
  return { server, ani, budi, chat };
}
