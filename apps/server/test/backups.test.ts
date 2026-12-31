import { randomBytes } from "node:crypto";
import { KEYS_AT_ONCE, type KeyBackup, keyBackupsSchema } from "@chatara/shared";
import { afterAll, describe, expect, test } from "vitest";
import {
  call,
  expectError,
  hasServices,
  login,
  newPhone,
  redis,
  useLogin,
  uuidv7,
} from "./login.ts";

type Login = Awaited<ReturnType<typeof login>>;

const random = (bytes: number) => randomBytes(bytes).toString("base64").replace(/=+$/, "");
const newKeys = (accountKey = random(32)) => ({
  accountKey,
  identityKey: random(32),
  signingKey: random(32),
  certificate: random(64),
});
const backup = (extra: Partial<KeyBackup> = {}): KeyBackup => ({
  senderId: uuidv7(),
  groupId: random(32),
  firstIndex: 5,
  body: random(48),
  ...extra,
});

describe.skipIf(!hasServices)("cadangan kunci", () => {
  useLogin();
  const userIds: string[] = [];
  afterAll(async () => {
    const limits = userIds.flatMap((id) => [`key-reset:${id}`, `backups:${id}`]);
    if (limits.length) await redis.del(...limits);
  });

  const signIn = async (phone = newPhone()) => {
    const session = await login("android", phone);
    userIds.push(session.user.id);
    return session;
  };
  const save = (who: Login, backups: unknown) =>
    call("POST", "/v1/keys/backups", who.accessToken, { backups });
  const saved = async (who: Login, ...backups: KeyBackup[]) => {
    const response = await save(who, backups);
    expect(response.statusCode, response.body).toBe(204);
  };
  const find = async (who: Login, ...wanted: KeyBackup[]) => {
    const groups = wanted.map(({ senderId, groupId }) => ({ senderId, groupId }));
    const response = await call("POST", "/v1/keys/backups/find", who.accessToken, { groups });
    expect(response.statusCode, response.body).toBe(200);
    return keyBackupsSchema.parse(response.json());
  };
  const register = async (who: Login, body: object) => {
    const response = await call("PUT", "/v1/keys", who.accessToken, body);
    expect(response.statusCode, response.body).toBe(204);
  };

  test("simpan lalu cari: hanya milik sendiri, yang tidak ada tidak ikut", async () => {
    const [a, b] = [await signIn(), await signIn()];
    const [one, two] = [backup(), backup()];
    await saved(a, one, two);
    expect(await find(a, one, backup())).toEqual([one]);
    // Pengirim dan kelompok harus cocok keduanya.
    expect(await find(a, { ...one, groupId: two.groupId })).toEqual([]);
    expect(await find(b, one, two)).toEqual([]);

    const other = { ...one, firstIndex: 0, body: "milik-b" };
    await saved(b, other);
    expect(await find(a, one)).toEqual([one]);
    expect(await find(b, one)).toEqual([other]);
  });

  test("hanya firstIndex yang lebih kecil yang menggantikan", async () => {
    const a = await signIn();
    const first = backup();
    await saved(a, first);
    for (const firstIndex of [6, 5]) await saved(a, { ...first, firstIndex, body: "lain" });
    expect(await find(a, first)).toEqual([first]);
    const better = { ...first, firstIndex: 4, body: "lebih-awal" };
    await saved(a, better);
    expect(await find(a, first)).toEqual([better]);
  });

  test("isi yang sama dua kali dalam satu permintaan tidak gagal", async () => {
    const a = await signIn();
    const one = backup();
    await saved(a, one, one);
    expect(await find(a, one)).toEqual([one]);
  });

  test("dalam satu permintaan, firstIndex terkecil yang menang apa pun urutannya", async () => {
    const a = await signIn();
    for (const order of [
      [1, 9],
      [9, 1],
    ]) {
      const one = backup();
      await saved(a, ...order.map((firstIndex) => ({ ...one, firstIndex })));
      expect(await find(a, one), order.join()).toEqual([{ ...one, firstIndex: 1 }]);
    }
  });

  test("salah bentuk ditolak 400, tanpa login 401", async () => {
    const a = await signIn();
    const good = backup();
    for (const backups of [
      undefined,
      [],
      [{ ...good, senderId: "abc" }],
      [{ ...good, groupId: "pendek" }],
      [{ ...good, firstIndex: -1 }],
      [{ ...good, firstIndex: 2_147_483_648 }],
      [{ ...good, body: "" }],
      [{ ...good, body: "x".repeat(1025) }],
      Array.from({ length: KEYS_AT_ONCE + 1 }, () => good),
    ]) {
      expectError(await save(a, backups), 400, "invalid_request");
    }
    for (const groups of [undefined, [], [{ senderId: good.senderId }]]) {
      const response = await call("POST", "/v1/keys/backups/find", a.accessToken, { groups });
      expectError(response, 400, "invalid_request");
    }
    expect(await find(a, good)).toEqual([]);
    for (const path of ["/v1/keys/backups", "/v1/keys/backups/find"]) {
      expectError(await call("POST", path, undefined, {}), 401, "unauthorized");
    }
  });

  test("terhapus saat kunci akun diganti, tidak saat daftar ulang dengan kunci yang sama", async () => {
    const [a, b] = [await signIn(), await signIn()];
    const keys = newKeys();
    await register(a, keys);
    const one = backup();
    await saved(a, one);
    await saved(b, one);

    await register(a, newKeys(keys.accountKey));
    expect(await find(a, one)).toEqual([one]);

    await register(a, { ...newKeys(), isReset: true });
    expect(await find(a, one)).toEqual([]);
    expect(await find(b, one)).toEqual([one]);
  });
});
