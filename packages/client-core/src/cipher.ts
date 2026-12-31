import {
  CryptoError,
  type DeviceCrypto,
  type SealedGroup,
  type SealedInbound,
  type SealedSession,
} from "@chatara/crypto";
import {
  type ClaimedPrekeys,
  type DeviceIdentity,
  type Envelope,
  type GroupKey,
  type InboxItem,
  KEYS_AT_ONCE,
  type KeyBackup,
  type KeyOwner,
  type Message,
  type NewMessage,
  publicKeySchema,
  type Roster,
  type SendEnvelopes,
} from "@chatara/shared";
import { z } from "zod";
import type { DeviceKeys, Keyring, KeyStore } from "./keyring.ts";

/** Kunci percakapan diganti setelah sebanyak ini pesan, atau selama ini. */
const GROUP_MESSAGES = 100;
const GROUP_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Dua perangkat bisa sama-sama memulai sesi, jadi yang sebelumnya ikut disimpan. */
const SESSIONS_MAX = 5;

/** Permintaan ke server untuk membagikan dan mengambil kunci percakapan. */
export interface CipherApi {
  getRoster(conversationId: string): Promise<Roster>;
  claimPrekeys(conversationId: string, deviceIds: string[]): Promise<ClaimedPrekeys>;
  sendEnvelopes(conversationId: string, envelopes: SendEnvelopes["envelopes"]): Promise<void>;
  getInbox(): Promise<InboxItem[]>;
  clearInbox(ids: string[]): Promise<void>;
  saveBackups(backups: KeyBackup[]): Promise<void>;
  findBackups(groups: GroupKey[]): Promise<KeyBackup[]>;
}

/** Isi `payload` di server. `group` menunjuk kunci yang dipakai. */
const sealedSchema = z.object({ group: publicKeySchema, body: z.string() });

/**
 * Yang ada di dalam kuncinya. Selain `content`, semuanya juga dikirim terbuka, lalu dibandingkan
 * penerimanya. Server jadi tidak bisa memindahkan, memutar ulang, atau mengganti jenis pesannya.
 */
const openedSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  senderId: z.string(),
  kind: z.string(),
  targetId: z.string().nullable(),
  /** Kosong untuk `delete`. */
  content: z.record(z.string(), z.unknown()).nullable(),
});

/** Isi kiriman antar perangkat. */
const parcelContentSchema = z.discriminatedUnion("type", [
  /** Kunci untuk membuka pesan dari `senderId`. */
  z.object({ type: z.literal("key"), senderId: z.string(), key: z.string() }),
  /** Meminta kunci yang tidak pernah sampai. */
  z.object({
    type: z.literal("request"),
    conversationId: z.string(),
    senderId: z.string(),
    groupId: z.string(),
  }),
]);
/** Nama keduanya ikut dikunci, supaya kirimannya tidak bisa diteruskan ke orang lain. */
const parcelSchema = z.intersection(
  z.object({ from: z.string(), to: z.string() }),
  parcelContentSchema,
);
type ParcelContent = z.infer<typeof parcelContentSchema>;

/** Kunci percakapan milik perangkat ini, untuk satu percakapan. */
interface OwnGroup {
  group: SealedGroup;
  id: string;
  createdAt: number;
  /** Banyaknya pesan yang sudah dikunci dengannya. */
  count: number;
  /** Kunci identitas semua perangkat yang sudah memilikinya. */
  devices: string[];
}

/** Siapa yang boleh memiliki satu kunci percakapan, dan mulai dari pesan ke berapa. */
type Audience = Record<string, { accountKey: string; from: number }>;

interface Inbound {
  inbound: SealedInbound;
  /** Pesan sebelum nomor ini tidak bisa dibuka. */
  firstIndex: number;
}

/** Kunci yang belum dititipkan ke server. */
type UnsavedKey = GroupKey & Pick<Inbound, "firstIndex">;

/** Kunci akun seseorang yang pernah terlihat. */
interface KnownPerson {
  accountKey: string;
  former: string[];
  /** Kapan terakhir berubah, dalam milidetik. Kosong kalau belum pernah. */
  changedAt?: number;
}

type Target = KeyOwner & DeviceIdentity;

/** Daftar perangkat yang sudah diperiksa. */
interface CheckedRoster {
  version: string;
  people: KeyOwner[];
  devices: Target[];
}

/** Yang harus dijawab dengan mengirim kunci. */
interface KeyRequest {
  parcel: Extract<ParcelContent, { type: "request" }>;
  target: Target;
}

const inboundName = ({ senderId, groupId }: GroupKey) => `inbound:${senderId}:${groupId}`;
const audienceName = (groupId: string) => `audience:${groupId}`;
const sessionName = (identityKey: string) => `session:${identityKey}`;

/** `undefined` kalau isinya tidak bisa dibuka. Kesalahan lain tetap dilempar. */
function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    if (error instanceof CryptoError) return undefined;
    throw error;
  }
}

/** `undefined` kalau bentuknya tidak dikenali. Isinya dari perangkat lain, jadi diperiksa. */
function parseJson<T>(schema: z.ZodType<T>, text: string): T | undefined {
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

function chunksOf<T>(list: T[]): T[][] {
  const chunks: T[][] = [];
  for (let at = 0; at < list.length; at += KEYS_AT_ONCE) {
    chunks.push(list.slice(at, at + KEYS_AT_ONCE));
  }
  return chunks;
}

/** Bisa juga pesan yang belum terkirim, jadi belum punya nomor urut. */
type AnyMessage = Omit<Message, "seq">;

/** Kunci yang dibutuhkan pesan ini. `undefined` kalau pesannya memang tidak terkunci. */
function groupKeyOf({ enc, senderId, payload }: AnyMessage): GroupKey | undefined {
  const sealed = enc === 0 ? undefined : parseJson(sealedSchema, payload);
  return sealed && { senderId, groupId: sealed.group };
}

type SealedMessage = Pick<NewMessage, "enc" | "payload" | "roster">;

interface CipherOptions {
  userId: string;
  api: CipherApi;
  store: KeyStore;
  crypto: DeviceCrypto;
  keyring: Keyring;
}

/** Mengunci pesan sebelum dikirim, dan membuka yang diterima. */
export function createCipher({ userId, api, store, crypto, keyring }: CipherOptions) {
  const rosters = new Map<string, CheckedRoster>();
  /** Perangkat yang tanda tangannya sudah pernah diperiksa dan cocok. */
  const certified = new Set<string>();
  /** Kunci yang sudah dicari ke mana-mana selama tersambung kali ini. */
  const absent = new Set<string>();
  /** Yang sudah diminta ke pengirimnya selama aplikasinya terbuka. */
  const requested = new Set<string>();

  let identity: string | undefined;
  async function ownIdentity() {
    identity ??= (await keyring.openDevice()).identityKey;
    return identity;
  }
  /**
   * Kunci perangkat bisa hilang sendirian, lalu diganti yang baru. Catatan yang tersegel dengan
   * kunci lama tidak bisa dibuka lagi, jadi namanya dibuat berbeda supaya tidak terpakai.
   */
  const fullName = async (name: string) => `${await ownIdentity()}:${name}`;

  async function read<T>(name: string): Promise<T | undefined> {
    const saved = await store.read(await fullName(name));
    return saved === undefined ? undefined : JSON.parse(saved);
  }

  async function write(entries: Record<string, unknown>, device?: DeviceKeys) {
    const texts: Record<string, string> = {};
    for (const [name, value] of Object.entries(entries)) {
      texts[await fullName(name)] = JSON.stringify(value);
    }
    await store.write({ ...texts, ...(device && { device: JSON.stringify(device) }) });
  }

  /** Perubahan yang dikumpulkan dulu, lalu disimpan bersama. */
  function createDraft() {
    const changes = new Map<string, unknown>();
    let device: DeviceKeys | undefined;
    return {
      read: async <T>(name: string): Promise<T | undefined> =>
        changes.has(name) ? (changes.get(name) as T) : read<T>(name),
      set(name: string, value: unknown) {
        changes.set(name, value);
      },
      setDevice(next: DeviceKeys) {
        device = next;
      },
      async save() {
        if (changes.size > 0) await write(Object.fromEntries(changes), device);
        changes.clear();
      },
    };
  }
  type Draft = ReturnType<typeof createDraft>;

  /** Apakah perangkat ini memang ditandatangani kunci akun pemiliknya. */
  function isCertified(device: Target) {
    const { userId, accountKey, deviceId, identityKey, signingKey, certificate } = device;
    const claim = { userId, accountKey, deviceId, identityKey, signingKey, certificate };
    const id = Object.values(claim).join();
    if (!certified.has(id) && crypto("verifyDevice", claim).isValid) certified.add(id);
    return certified.has(id);
  }

  /**
   * Kunci akun milik orang ini. Milik sendiri tidak pernah diambil dari server, dan milik orang
   * lain diingat, supaya perubahannya ketahuan. Dengan `mayBeFormer`, yang lama tidak dianggap
   * perubahan: kirimannya bisa saja dibuat sebelum kuncinya diganti.
   */
  async function recognize(owner: KeyOwner, mayBeFormer = false): Promise<KeyOwner> {
    if (owner.userId === userId) {
      return { userId, accountKey: (await keyring.ownAccount()).accountKey };
    }
    const { accountKey } = owner;
    const name = `person:${owner.userId}`;
    // Tidak tersegel, jadi tetap berlaku walau kunci perangkatnya berganti.
    const saved = await store.read(name);
    const known: KnownPerson | undefined = saved && JSON.parse(saved);
    const isKnown =
      known?.accountKey === accountKey || (mayBeFormer && known?.former.includes(accountKey));
    if (!isKnown) {
      const former = known ? [...known.former, known.accountKey] : [];
      const person = { accountKey, former, ...(known && { changedAt: Date.now() }) };
      await store.write({ [name]: JSON.stringify(person satisfies KnownPerson) });
    }
    return { userId: owner.userId, accountKey };
  }

  /** Daftar perangkat dari server, tanpa yang tanda tangannya tidak cocok. */
  async function findRoster(conversationId: string): Promise<CheckedRoster> {
    const known = rosters.get(conversationId);
    if (known) return known;
    const { version, people } = await api.getRoster(conversationId);
    const checked: CheckedRoster = { version, people: [], devices: [] };
    for (const { devices, ...person } of people) {
      const owner = await recognize(person);
      checked.people.push(owner);
      checked.devices.push(...devices.map((each) => ({ ...each, ...owner })).filter(isCertified));
    }
    rosters.set(conversationId, checked);
    return checked;
  }

  /** Server tidak boleh menyelipkan orang yang tidak terlihat di daftar anggota. */
  async function findExpectedRoster(conversationId: string, memberIds: string[]) {
    const isExpected = ({ people }: CheckedRoster) =>
      people.every((person) => memberIds.includes(person.userId));
    const known = await findRoster(conversationId);
    if (isExpected(known)) return known;
    // Bisa jadi hanya daftar lama, yang masih berisi anggota yang baru saja keluar.
    rosters.delete(conversationId);
    const latest = await findRoster(conversationId);
    if (isExpected(latest)) return latest;
    rosters.delete(conversationId);
    throw new Error("Anggotanya belum sama dengan yang ada di server");
  }

  /** Memulai sesi dengan perangkat yang belum pernah dikirimi. */
  async function startSessions(conversationId: string, targets: Target[]) {
    const { device } = await keyring.openDevice();
    const sessions = new Map<string, SealedSession>();
    for (const some of chunksOf(targets)) {
      const byId = new Map(some.map((target) => [target.deviceId, target]));
      for (const { deviceId, prekey } of await api.claimPrekeys(conversationId, [...byId.keys()])) {
        const target = byId.get(deviceId);
        if (!target) continue;
        const { identityKey, signingKey } = target;
        // Yang tanda tangannya tidak cocok dilewati. Bisa jadi ditukar di tengah jalan.
        const started = attempt(() =>
          crypto("startSession", { device, identityKey, signingKey, prekey }),
        );
        if (started) sessions.set(identityKey, started.session);
      }
    }
    return sessions;
  }

  /** Mengirim satu kiriman ke beberapa perangkat. Hasilnya perangkat yang bisa dikirimi. */
  async function post(
    draft: Draft,
    conversationId: string,
    targets: Target[],
    content: ParcelContent,
  ): Promise<Target[]> {
    const sessions = new Map<string, SealedSession[]>();
    for (const { identityKey } of targets) {
      sessions.set(identityKey, (await draft.read(sessionName(identityKey))) ?? []);
    }
    const strangers = targets.filter(({ identityKey }) => !sessions.get(identityKey)?.length);
    for (const [identityKey, session] of await startSessions(conversationId, strangers)) {
      sessions.set(identityKey, [session]);
    }

    const reached: Target[] = [];
    const envelopes: SendEnvelopes["envelopes"] = [];
    for (const target of targets) {
      const { deviceId, identityKey } = target;
      const [session, ...others] = sessions.get(identityKey) ?? [];
      if (!session) continue;
      const parcel = { ...content, from: userId, to: target.userId };
      const sent = crypto("encrypt", { session, text: JSON.stringify(parcel) });
      draft.set(sessionName(identityKey), [sent.session, ...others]);
      envelopes.push({ ...sent.message, deviceId });
      reached.push(target);
    }
    // Disimpan sebelum dikirim, supaya kunci pesannya tidak pernah terpakai dua kali.
    await draft.save();
    for (const some of chunksOf(envelopes)) await api.sendEnvelopes(conversationId, some);
    return reached;
  }

  /** Tidak mengganti yang bisa membuka lebih banyak pesan. */
  async function keepInbound(
    draft: Draft,
    group: GroupKey,
    { inbound, firstIndex }: Inbound,
    isBackedUp = false,
  ) {
    const name = inboundName(group);
    const known = await draft.read<Inbound>(name);
    if (known && known.firstIndex <= firstIndex) return;
    draft.set(name, { inbound, firstIndex });
    if (isBackedUp) return;
    const waiting = (await draft.read<UnsavedKey[]>("unsaved")) ?? [];
    const others = waiting.filter((each) => inboundName(each) !== name);
    draft.set("unsaved", [...others, { ...group, firstIndex }]);
  }

  /** Kunci percakapan yang masih boleh dipakai, atau yang baru. */
  async function openGroup(draft: Draft, conversationId: string, roster: CheckedRoster) {
    const known = await draft.read<OwnGroup>(`group:${conversationId}`);
    if (known) {
      const devices = new Set(roster.devices.map(({ identityKey }) => identityKey));
      const people = new Map(roster.people.map((person) => [person.userId, person.accountKey]));
      const audience = (await draft.read<Audience>(audienceName(known.id))) ?? {};
      const isCurrent =
        known.count < GROUP_MESSAGES &&
        Date.now() - known.createdAt < GROUP_AGE_MS &&
        // Yang sudah keluar tidak boleh membuka pesan berikutnya.
        known.devices.every((identityKey) => devices.has(identityKey)) &&
        Object.entries(audience).every(([id, { accountKey }]) => people.get(id) === accountKey);
      if (isCurrent) return { own: known, audience };
    }
    const { group, id, inbound, firstIndex } = crypto("newGroup", {});
    await keepInbound(draft, { senderId: userId, groupId: id }, { inbound, firstIndex });
    const own: OwnGroup = { group, id, createdAt: Date.now(), count: 0, devices: [] };
    return { own, audience: {} };
  }

  /** Membagikan kunci percakapan ke perangkat yang belum memilikinya. */
  async function shareGroup(
    draft: Draft,
    conversationId: string,
    roster: CheckedRoster,
    { own, audience }: { own: OwnGroup; audience: Audience },
  ) {
    const newcomers = roster.people.filter((person) => !audience[person.userId]);
    if (newcomers.length > 0) {
      const added = newcomers.map(({ userId, accountKey }) => [
        userId,
        { accountKey, from: own.count },
      ]);
      draft.set(audienceName(own.id), { ...audience, ...Object.fromEntries(added) });
    }

    const identityKey = await ownIdentity();
    const missing = roster.devices.filter(
      (device) => device.identityKey !== identityKey && !own.devices.includes(device.identityKey),
    );
    if (missing.length === 0) return own;
    const group = { senderId: userId, groupId: own.id };
    const known = await draft.read<Inbound>(inboundName(group));
    if (!known) throw new Error("Kunci percakapan sendiri tidak ada");
    const { key } = crypto("exportGroup", { inbound: known.inbound, from: own.count });
    const content = { type: "key", senderId: userId, key } as const;
    const reached = await post(draft, conversationId, missing, content);
    return { ...own, devices: [...own.devices, ...reached.map((each) => each.identityKey)] };
  }

  async function seal(message: AnyMessage, memberIds: string[]): Promise<SealedMessage> {
    const { id, conversationId, kind, targetId, payload } = message;
    const draft = createDraft();
    const roster = await findExpectedRoster(conversationId, memberIds);
    const opened = await openGroup(draft, conversationId, roster);
    const own = await shareGroup(draft, conversationId, roster, opened);
    const content = payload === "" ? null : JSON.parse(payload);
    const text = JSON.stringify({ id, conversationId, senderId: userId, kind, targetId, content });
    const { group, body } = crypto("encryptGroup", { group: own.group, text });
    draft.set(`group:${conversationId}`, { ...own, group, count: own.count + 1 });
    await draft.save();
    return { enc: 1, payload: JSON.stringify({ group: own.id, body }), roster: roster.version };
  }

  /** `undefined` kalau belum bisa dibuka, atau isinya tidak cocok dengan yang dikatakan server. */
  async function openMessage<Each extends AnyMessage>(message: Each): Promise<Each | undefined> {
    // Isinya sudah dihapus pengirimnya. Perintah hapusnya sendiri tidak pernah kosong.
    if (message.payload === "" && message.kind !== "delete") return { ...message, enc: 0 };
    // Hanya catatan dari server sendiri yang boleh tidak terkunci.
    if (message.enc === 0) return ["system", "call"].includes(message.kind) ? message : undefined;
    const sealed = parseJson(sealedSchema, message.payload);
    if (!sealed) return undefined;
    const { senderId } = message;
    const known = await read<Inbound>(inboundName({ senderId, groupId: sealed.group }));
    if (!known) return undefined;
    const { inbound } = known;
    const text = attempt(() => crypto("decryptGroup", { inbound, body: sealed.body }))?.text;
    const opened = text === undefined ? undefined : parseJson(openedSchema, text);
    const isGenuine =
      opened &&
      opened.id === message.id &&
      opened.conversationId === message.conversationId &&
      opened.senderId === senderId &&
      opened.kind === message.kind &&
      opened.targetId === message.targetId &&
      (opened.content === null) === (message.kind === "delete");
    if (!isGenuine) return undefined;
    const payload = opened.content === null ? "" : JSON.stringify(opened.content);
    return { ...message, enc: 0, payload };
  }

  /** Membuka satu kiriman, dan mencatat perubahan sesinya di `draft`. */
  async function openEnvelope(draft: Draft, identityKey: string, message: Envelope) {
    const name = sessionName(identityKey);
    const sessions = (await draft.read<SealedSession[]>(name)) ?? [];
    for (const session of sessions) {
      const opened = attempt(() => crypto("decrypt", { session, message }));
      if (!opened) continue;
      // Yang terakhir berhasil dipakai untuk mengirim balik, jadi kedua sisi memakai sesi yang sama.
      draft.set(name, [opened.session, ...sessions.filter((each) => each !== session)]);
      return opened.text;
    }
    const own = await keyring.openDevice();
    const accepted =
      message.type === 0
        ? attempt(() => crypto("acceptSession", { device: own.device, identityKey, message }))
        : undefined;
    if (!accepted) {
      // Sesinya rusak. Kiriman berikutnya ke perangkat itu memulai sesi baru.
      draft.set(name, []);
      return undefined;
    }
    draft.setDevice({ ...own, device: accepted.device });
    draft.set(name, [accepted.session, ...sessions].slice(0, SESSIONS_MAX));
    return accepted.text;
  }

  /** Hasilnya kiriman yang masih harus dijawab. */
  async function receiveItem(
    draft: Draft,
    { sender, type, body }: InboxItem,
  ): Promise<KeyRequest | undefined> {
    const target = { ...sender, ...(await recognize(sender, true)) };
    if (!isCertified(target)) return undefined;
    const text = await openEnvelope(draft, sender.identityKey, { type, body });
    const parcel = text === undefined ? undefined : parseJson(parcelSchema, text);
    if (parcel?.from !== target.userId || parcel.to !== userId) return undefined;
    if (parcel.type === "request") return { parcel, target };

    // Kunci milik orang lain hanya diterima dari perangkat sendiri.
    const { senderId, key } = parcel;
    if (senderId !== target.userId && target.userId !== userId) return undefined;
    const imported = attempt(() => crypto("importGroup", { key }));
    if (imported) await keepInbound(draft, { senderId, groupId: imported.id }, imported);
    return undefined;
  }

  /**
   * Mengirim ulang kunci yang tidak sampai. Hanya untuk perangkat sendiri, atau orang yang memang
   * boleh membacanya sejak awal, dengan kunci akun yang sama.
   */
  async function answer({ parcel, target }: KeyRequest) {
    const { conversationId, senderId, groupId } = parcel;
    let from = 0;
    if (target.userId !== userId) {
      const audience = await read<Audience>(audienceName(groupId));
      const allowed = audience?.[target.userId];
      if (senderId !== userId || allowed?.accountKey !== target.accountKey) return;
      from = allowed.from;
    }
    const known = await read<Inbound>(inboundName({ senderId, groupId }));
    if (!known) return;
    const { key } = crypto("exportGroup", { inbound: known.inbound, from });
    await post(createDraft(), conversationId, [target], { type: "key", senderId, key });
  }

  async function emptyInbox() {
    let items: InboxItem[];
    do {
      items = await api.getInbox();
      if (items.length === 0) return;
      // Yang sudah diproses tidak bisa dibuka dua kali, jadi diingat sampai terhapus di server.
      const handled = new Set(await read<string[]>("handled"));
      const requests: KeyRequest[] = [];
      for (const item of items) {
        if (handled.has(item.id)) continue;
        const draft = createDraft();
        const request = await receiveItem(draft, item);
        if (request) requests.push(request);
        draft.set("handled", [...handled.add(item.id)]);
        await draft.save();
      }
      await api.clearInbox(items.map(({ id }) => id));
      await write({ handled: [] });
      // Kalau gagal dijawab, akan diminta lagi.
      for (const request of requests) await answer(request).catch(() => {});
    } while (items.length === KEYS_AT_ONCE);
  }

  /** Yang datang bersamaan menunggu pengambilan yang sama, asalkan belum dimulai. */
  let receiving: Promise<void> | undefined;
  function receiveKeys(): Promise<void> {
    receiving ??= store.exclusive(() => {
      receiving = undefined;
      return emptyInbox();
    });
    return receiving;
  }

  async function restoreGroups(groups: GroupKey[]) {
    const { account } = await keyring.ownAccount();
    for (const some of chunksOf(groups)) {
      const backups = await api.findBackups(some);
      await store.exclusive(async () => {
        const draft = createDraft();
        for (const { senderId, groupId, body } of backups) {
          const group = { senderId, groupId };
          const id = inboundName(group);
          const backup = attempt(() => crypto("openBackup", { account, id, body }));
          const imported = backup && attempt(() => crypto("importGroup", { key: backup.text }));
          if (imported?.id === groupId) await keepInbound(draft, group, imported, true);
        }
        await draft.save();
      });
    }
  }

  /** Meminta kunci ke perangkat pengirimnya, dan ke perangkat sendiri yang lain. */
  async function requestGroups(conversationId: string, groups: GroupKey[]) {
    const { devices } = await findRoster(conversationId);
    const identityKey = await ownIdentity();
    for (const group of groups) {
      const name = inboundName(group);
      if (requested.has(name)) continue;
      const targets = devices.filter(
        (device) =>
          device.identityKey !== identityKey &&
          (device.userId === group.senderId || device.userId === userId),
      );
      if (targets.length === 0) continue;
      const content = { type: "request", conversationId, ...group } as const;
      await post(createDraft(), conversationId, targets, content);
      requested.add(name);
    }
  }

  /**
   * Membuka pesan dari satu percakapan. Yang belum bisa dibuka tetap ikut, dengan `enc` 1, dan
   * kuncinya sudah dicari ke cadangan dan diminta ke pengirimnya.
   */
  async function open<Each extends AnyMessage>(messages: Each[]): Promise<Each[]> {
    const opened = new Map<string, Each>();
    /** Hasilnya kunci yang masih kurang, dan belum pernah dicari. */
    async function openRest() {
      const missing = new Map<string, GroupKey>();
      for (const message of messages) {
        if (opened.has(message.id)) continue;
        const result = await openMessage(message);
        const group = groupKeyOf(message);
        if (result) opened.set(message.id, result);
        else if (group && !absent.has(inboundName(group))) missing.set(inboundName(group), group);
      }
      return [...missing.values()];
    }

    let missing = await openRest();
    if (missing.length > 0) {
      // Kuncinya selalu dikirim sebelum pesannya, jadi biasanya sudah menunggu di server.
      await receiveKeys();
      missing = await openRest();
    }
    if (missing.length > 0) {
      await restoreGroups(missing);
      missing = await openRest();
    }
    const [first] = messages;
    if (first && missing.length > 0) {
      for (const group of missing) absent.add(inboundName(group));
      const wanted = missing;
      // Jawabannya datang belakangan, dan tidak ada gunanya menunggu kalau gagal.
      store.exclusive(() => requestGroups(first.conversationId, wanted)).catch(() => {});
    }
    return messages.map((message) => opened.get(message.id) ?? { ...message, enc: 1 });
  }

  /** Menitipkan kunci percakapan baru ke server, untuk perangkat sendiri berikutnya. */
  async function saveBackups() {
    const waiting = (await read<UnsavedKey[]>("unsaved")) ?? [];
    if (waiting.length === 0) return;
    const { account } = await keyring.ownAccount();
    for (const some of chunksOf(waiting)) {
      const backups: KeyBackup[] = [];
      for (const { firstIndex, ...group } of some) {
        const id = inboundName(group);
        const { inbound } = (await read<Inbound>(id)) ?? {};
        const exported = inbound && attempt(() => crypto("exportGroup", { inbound }));
        if (!exported) continue;
        const { body } = crypto("sealBackup", { account, id, text: exported.key });
        backups.push({ ...group, firstIndex, body });
      }
      if (backups.length > 0) await api.saveBackups(backups);
      // Yang sementara itu mendapat kunci lebih awal tetap menunggu.
      const done = new Set(some.map((each) => JSON.stringify(each)));
      await store.exclusive(async () => {
        const latest = (await read<UnsavedKey[]>("unsaved")) ?? [];
        const rest = latest.filter((each) => !done.has(JSON.stringify(each)));
        await write({ unsaved: rest });
      });
    }
  }

  return {
    /** Mengunci pesan untuk semua perangkat milik `memberIds`. */
    seal: (message: AnyMessage, memberIds: string[]) =>
      store.exclusive(() => seal(message, memberIds)),
    open,

    /** Dipanggil kalau server bilang daftar perangkatnya sudah berubah. */
    forgetRoster(conversationId: string) {
      rosters.delete(conversationId);
    },

    /** Mengambil kunci yang dikirim perangkat lain. */
    receiveKeys,

    saveBackups,

    /** Dipanggil setiap tersambung, supaya kunci yang dulu tidak ada dicari lagi. */
    searchAgain() {
      absent.clear();
    },
  };
}

export type Cipher = ReturnType<typeof createCipher>;
