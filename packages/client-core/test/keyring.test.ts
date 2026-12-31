import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createCrypto, type RunCrypto } from "@chatara/crypto";
import { loadCrypto } from "@chatara/crypto/web";
import { addPrekeysSchema, type KeyStatus, type Prekey, registerKeysSchema } from "@chatara/shared";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { ApiFailure, ShownError } from "../src/api.ts";
import { createKeyring, createLinkKeys, createLock, type KeyStore } from "../src/keyring.ts";

let run: RunCrypto;
beforeAll(async () => {
  const wasm = readFileSync(new URL("../../crypto/lib/crypto.wasm", import.meta.url));
  ({ run } = await loadCrypto(wasm));
});

const USER = crypto.randomUUID();
const deviceCrypto = () => createCrypto(run, randomBytes(32).toString("base64").replace(/=+$/, ""));

function memoryKeys() {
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

interface Registered {
  accountKey: string;
  identityKey: string;
  signingKey: string;
  certificate: string;
  fallback?: Prekey;
  prekeys: Map<string, Prekey>;
}

/** Meniru `apps/server/src/keys/keys.ts`. */
function fakeServer() {
  const state = {
    accountKey: null as string | null,
    devices: new Map<string, Registered>(),
    /** Semua permintaan yang mengubah sesuatu. */
    sent: [] as [string, unknown][],
    /** Permintaan yang jaringannya putus, satu kali. */
    offline: undefined as "getStatus" | "register" | "addPrekeys" | undefined,
  };
  const reach = (name: typeof state.offline) => {
    if (state.offline !== name) return;
    state.offline = undefined;
    throw new ApiFailure("offline", "putus");
  };
  const conflict = () => new ApiFailure("conflict", "bentrok");

  const api = (deviceId: string) => ({
    async getStatus(): Promise<KeyStatus> {
      reach("getStatus");
      const found = state.devices.get(deviceId);
      const device = found?.accountKey === state.accountKey ? found : undefined;
      return {
        deviceId,
        accountKey: state.accountKey,
        identityKey: device?.identityKey ?? null,
        prekeyCount: device?.prekeys.size ?? 0,
      };
    },
    async register(input: Parameters<typeof registerKeysSchema.parse>[0]) {
      reach("register");
      const { isReset, ...keys } = registerKeysSchema.parse(input);
      const isReplacing = state.accountKey !== null && state.accountKey !== keys.accountKey;
      if (isReplacing && !isReset) throw conflict();
      if (isReplacing) {
        for (const id of state.devices.keys()) if (id !== deviceId) state.devices.delete(id);
      }
      state.sent.push(["register", input]);
      state.accountKey = keys.accountKey;
      const known = state.devices.get(deviceId);
      const isSame = known?.identityKey === keys.identityKey;
      state.devices.set(deviceId, {
        ...(isSame ? known : { prekeys: new Map() }),
        ...keys,
      });
    },
    async addPrekeys(input: Parameters<typeof addPrekeysSchema.parse>[0]) {
      reach("addPrekeys");
      const { prekeys, fallback } = addPrekeysSchema.parse(input);
      const device = state.devices.get(deviceId);
      if (!device) throw conflict();
      const next = new Map(device.prekeys);
      for (const prekey of prekeys) next.set(prekey.key, prekey);
      if (next.size > 50) throw new ApiFailure("invalid_request", "kebanyakan");
      state.sent.push(["addPrekeys", input]);
      device.prekeys = next;
      if (fallback) device.fallback = fallback;
    },
  });
  return { state, api };
}

type Server = ReturnType<typeof fakeServer>;

/** Satu perangkat milik `USER`. `store` dan `crypto` diisi untuk membukanya lagi. */
function device(
  server: Server,
  { deviceId = crypto.randomUUID(), memory = memoryKeys(), cipher = deviceCrypto() } = {},
) {
  const api = server.api(deviceId);
  const keyring = createKeyring({ userId: USER, api, store: memory.store, crypto: cipher });
  const read = (name: "account" | "device") => JSON.parse(memory.saved.get(name) ?? "null");
  const registered = () => server.state.devices.get(deviceId) as Registered;
  return { deviceId, memory, cipher, keyring, read, registered };
}

async function ready(server: Server) {
  const made = device(server);
  await made.keyring.sync();
  return made;
}

/** Akun yang sudah punya kunci, dan perangkat baru yang belum mendapatkannya. */
async function locked() {
  const server = fakeServer();
  const first = await ready(server);
  const next = device(server);
  await next.keyring.sync();
  return { server, first, next, code: await first.keyring.recoveryCode() };
}

/** Perangkat lain memulai sesi dengan satu kunci dari server, lalu `target` membukanya. */
function talk(target: ReturnType<typeof device>, prekey: Prekey) {
  const other = deviceCrypto();
  const own = other("newDevice", {});
  const { identityKey, signingKey } = target.registered();
  const { session } = other("startSession", {
    device: own.device,
    identityKey,
    signingKey,
    prekey,
  });
  const { message } = other("encrypt", { session, text: "halo" });
  return target.cipher("acceptSession", {
    device: target.read("device").device,
    identityKey: own.identityKey,
    message,
  }).text;
}

const shown = async (promise: Promise<unknown>, text: RegExp) => {
  const error = await promise.then(
    () => expect.unreachable("seharusnya gagal"),
    (error: unknown) => error,
  );
  expect(error).toBeInstanceOf(ShownError);
  expect((error as Error).message).toMatch(text);
};

const prekeysOf = (from: ReturnType<typeof device>) => [...from.registered().prekeys.values()];

describe("perangkat pertama", () => {
  test("membuat akun, mendaftar, dan menitipkan 50 kunci beserta cadangannya", async () => {
    const server = fakeServer();
    const first = device(server);
    const listener = vi.fn();
    first.keyring.subscribe(listener);
    expect(first.keyring.state()).toBe("checking");
    await first.keyring.sync();

    expect(first.keyring.state()).toBe("ready");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(server.state.sent.map(([name]) => name)).toEqual(["register", "addPrekeys"]);
    expect(server.state.sent[0]?.[1]).toMatchObject({ isReset: false });
    expect(first.registered().prekeys.size).toBe(50);
    expect(first.registered().fallback).toBeDefined();
    expect(server.state.accountKey).toBe(first.read("account").accountKey);
  });

  test("tanda tangan perangkat dan kuncinya diterima perangkat lain", async () => {
    const server = fakeServer();
    const first = await ready(server);
    const { accountKey, identityKey, signingKey, certificate } = first.registered();
    const claim = { userId: USER, deviceId: first.deviceId, identityKey, signingKey };
    const answer = deviceCrypto()("verifyDevice", { ...claim, accountKey, certificate });
    expect(answer.isValid).toBe(true);
    expect(talk(first, prekeysOf(first)[0] as Prekey)).toBe("halo");
    expect(talk(first, first.registered().fallback as Prekey)).toBe("halo");
  });

  test("sync kedua tidak mengirim apa pun, pendengar tidak dipanggil lagi", async () => {
    const server = fakeServer();
    const first = await ready(server);
    const listener = vi.fn();
    first.keyring.subscribe(listener);
    const sent = server.state.sent.length;
    await first.keyring.sync();
    expect(server.state.sent).toHaveLength(sent);
    expect(listener).not.toHaveBeenCalled();
  });

  test("ditambah sampai tepat 50 hanya kalau di bawah 25, semuanya bisa dipakai", async () => {
    const server = fakeServer();
    const first = await ready(server);
    const take = (left: number) => {
      const { prekeys } = first.registered();
      for (const key of [...prekeys.keys()].slice(left)) prekeys.delete(key);
    };
    take(25);
    await first.keyring.sync();
    expect(first.registered().prekeys.size).toBe(25);
    take(24);
    await first.keyring.sync();
    expect(first.registered().prekeys.size).toBe(50);

    // Dibuka lagi dari penyimpanan. Kunci lama dan baru masih dikenal.
    const again = device(server, first);
    await again.keyring.load();
    expect(again.keyring.state()).toBe("ready");
    for (const prekey of prekeysOf(again)) expect(talk(again, prekey)).toBe("halo");
  });

  test("dua perangkat membuat akun bersamaan: yang kalah terkunci", async () => {
    const server = fakeServer();
    const both = [device(server), device(server)];
    await Promise.all(both.map(({ keyring }) => keyring.sync()));
    expect(both.map(({ keyring }) => keyring.state()).sort()).toEqual(["locked", "ready"]);
    expect(server.state.devices.size).toBe(1);
  });
});

describe("kode pemulihan", () => {
  test("akun yang sudah punya kunci: terkunci, tidak membuat kunci akun baru", async () => {
    const { server, next } = await locked();
    expect(next.keyring.state()).toBe("locked");
    expect(next.read("account")).toBeNull();
    expect(server.state.devices.has(next.deviceId)).toBe(false);
  });

  test("kode yang salah atau salah ketik ditolak", async () => {
    const { next, code } = await locked();
    await shown(next.keyring.restore("abc"), /Kodenya belum benar/);
    const at = code.search(/[A-Z0-9]/);
    const typo = code.slice(0, at) + (code[at] === "A" ? "B" : "A") + code.slice(at + 1);
    await shown(next.keyring.restore(typo), /Kode/);
    expect(next.keyring.state()).toBe("locked");
    expect(next.read("account")).toBeNull();
  });

  test("kode akun lain ditolak", async () => {
    const { next } = await locked();
    const other = await ready(fakeServer());
    await shown(
      next.keyring.restore(await other.keyring.recoveryCode()),
      /tidak cocok dengan akunmu/,
    );
    expect(next.keyring.state()).toBe("locked");
    expect(next.read("account")).toBeNull();
  });

  test("kode yang benar, juga huruf kecil berspasi, membuka kunci yang sama", async () => {
    const { server, next, code } = await locked();
    await next.keyring.restore(` ${code.toLowerCase().replace(/[^a-z0-9]+/g, " \n ")}\n`);
    expect(next.keyring.state()).toBe("ready");
    expect(next.read("account").accountKey).toBe(server.state.accountKey);
    expect(next.registered().prekeys.size).toBe(50);
  });

  test("tanpa kunci akun tidak ada kode atau kiriman QR", async () => {
    const { next } = await locked();
    const link = createLinkKeys(deviceCrypto());
    await shown(next.keyring.recoveryCode(), /belum ada/);
    await shown(next.keyring.shareWith(link), /belum ada/);
  });
});

describe("kunci akun baru", () => {
  test("reset mengganti kunci akun dan mengeluarkan perangkat lain", async () => {
    const { server, first, next, code } = await locked();
    const old = server.state.accountKey;
    await next.keyring.reset();
    expect(next.keyring.state()).toBe("ready");
    expect(server.state.accountKey).not.toBe(old);
    expect(server.state.sent.findLast(([name]) => name === "register")?.[1]).toMatchObject({
      accountKey: server.state.accountKey,
      isReset: true,
    });
    expect([...server.state.devices.keys()]).toEqual([next.deviceId]);
    expect(await next.keyring.recoveryCode()).not.toBe(code);

    await first.keyring.sync();
    expect(first.keyring.state()).toBe("locked");
  });

  test("jaringan putus saat mendaftar pertama kali: pulih dengan kunci yang sama", async () => {
    const server = fakeServer();
    const first = device(server);
    server.state.offline = "register";
    await expect(first.keyring.sync()).rejects.toThrow("putus");
    expect(first.keyring.state()).toBe("checking");
    const { accountKey } = first.read("account");
    await first.keyring.sync();
    expect(first.keyring.state()).toBe("ready");
    expect(server.state.accountKey).toBe(accountKey);
  });

  test("jaringan putus saat menitipkan kunci: dikirim di sync berikutnya", async () => {
    const server = fakeServer();
    const first = device(server);
    server.state.offline = "addPrekeys";
    await expect(first.keyring.sync()).rejects.toThrow("putus");
    await first.keyring.sync();
    expect(first.keyring.state()).toBe("ready");
    expect(first.registered().prekeys.size).toBe(50);
    expect(talk(first, prekeysOf(first)[0] as Prekey)).toBe("halo");
  });

  test.each(["register", "addPrekeys"] as const)(
    "jaringan putus di %s saat reset: tetap bisa pulih",
    async (request) => {
      const { server, next } = await locked();
      server.state.offline = request;
      await expect(next.keyring.reset()).rejects.toThrow("putus");
      expect(next.keyring.state()).toBe("locked");

      await next.keyring.sync();
      // Kalau server belum menerimanya, masih terkunci dan reset diulang.
      expect(next.keyring.state()).toBe(request === "register" ? "locked" : "ready");
      if (request === "register") await next.keyring.reset();
      expect(next.keyring.state()).toBe("ready");
      expect(next.read("account").accountKey).toBe(server.state.accountKey);
      expect(next.registered().prekeys.size).toBe(50);
    },
  );
});

describe("membuka lagi", () => {
  test("load memulihkan ready dan locked tanpa jaringan", async () => {
    const { server, first, next } = await locked();
    for (const [made, state] of [
      [first, "ready"],
      [next, "locked"],
    ] as const) {
      const again = device(server, made);
      server.state.offline = "getStatus";
      await again.keyring.load();
      expect(again.keyring.state()).toBe(state);
    }
  });

  test("data dipindahkan ke HP lain: terkunci, lalu pulih dengan identitas baru", async () => {
    const server = fakeServer();
    const first = await ready(server);
    const code = await first.keyring.recoveryCode();
    const old = first.registered().identityKey;
    const moved = device(server, { deviceId: first.deviceId, memory: first.memory });

    await moved.keyring.load();
    expect(moved.keyring.state()).toBe("checking");
    await moved.keyring.sync();
    expect(moved.keyring.state()).toBe("locked");

    await moved.keyring.restore(code);
    expect(moved.keyring.state()).toBe("ready");
    expect(moved.registered().identityKey).not.toBe(old);
    expect(moved.registered().prekeys.size).toBe(50);
    expect(talk(moved, prekeysOf(moved)[0] as Prekey)).toBe("halo");
  });

  test("server menyebut kunci akun lain: terkunci, yang tersimpan tidak dihapus", async () => {
    const server = fakeServer();
    const first = await ready(server);
    const saved = first.memory.saved.get("account");
    server.state.accountKey = "x".repeat(43);
    await first.keyring.sync();
    expect(first.keyring.state()).toBe("locked");
    expect(first.memory.saved.get("account")).toBe(saved);
  });
});

describe("lewat QR", () => {
  test("perangkat baru mendapat kunci akun, dengan identitasnya sendiri", async () => {
    const { server, first, next } = await locked();
    const link = createLinkKeys(next.cipher);
    await link.accept(next.memory.store, await first.keyring.shareWith(link));
    await next.keyring.sync();

    expect(next.keyring.state()).toBe("ready");
    expect(next.read("account").accountKey).toBe(first.read("account").accountKey);
    expect(next.registered().identityKey).toBe(link.identityKey);
    expect(next.registered().identityKey).not.toBe(first.registered().identityKey);
    expect(next.registered().prekeys.size).toBe(50);
    // Kunci di QR tidak pernah sampai ke server.
    expect(JSON.stringify(server.state.sent)).not.toContain(link.prekey);
  });

  test("kiriman untuk perangkat lain ditolak, tidak ada yang tersimpan", async () => {
    const { first, next } = await locked();
    const message = await first.keyring.shareWith(createLinkKeys(deviceCrypto()));
    const before = [...next.memory.saved];
    await expect(createLinkKeys(next.cipher).accept(next.memory.store, message)).rejects.toThrow();
    expect([...next.memory.saved]).toEqual(before);
  });
});

test("createLock menjalankan satu per satu, juga setelah yang gagal", async () => {
  const lock = createLock();
  let finish = () => {};
  const failed = lock(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    throw new Error("gagal");
  });
  const next = vi.fn(async () => "lanjut");
  const result = lock(next);
  await Promise.resolve();
  expect(next).not.toHaveBeenCalled();
  finish();
  await expect(failed).rejects.toThrow("gagal");
  await expect(result).resolves.toBe("lanjut");
});
