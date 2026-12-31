/// <reference types="node" />
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test, vi } from "vitest";
import {
  CryptoError,
  createCrypto,
  createFileCrypto,
  type DeviceClaim,
  type DeviceCrypto,
  type Envelope,
  type Prekey,
  type SealedDevice,
} from "../src/index.ts";
import { loadCrypto, type WebCrypto } from "../src/web.ts";

const wasm = readFileSync(new URL("../lib/crypto.wasm", import.meta.url));
const newKey = () => randomBytes(32).toString("base64").replace(/=+$/, "");

let library: WebCrypto;
let run: WebCrypto["run"];
beforeAll(async () => {
  library = await loadCrypto(wasm);
  run = library.run;
});

function device() {
  const deviceKey = newKey();
  const crypto = createCrypto(run, deviceKey);
  return { deviceKey, crypto, ...crypto("newDevice", {}) };
}

/** Perangkat yang sudah punya kunci akun. */
function owner() {
  const own = device();
  return { ...own, ...own.crypto("newAccount", {}) };
}

function published(crypto: DeviceCrypto, sealed: SealedDevice) {
  const added = crypto("addPrekeys", { device: sealed, count: 3, fallback: true });
  const marked = crypto("markPrekeysPublished", { device: added.device });
  return { ...added, device: marked.device, prekey: added.prekeys[0] as Prekey };
}

function pair() {
  const alice = device();
  const bob = device();
  const keys = published(bob.crypto, bob.device);
  const started = alice.crypto("startSession", {
    device: alice.device,
    identityKey: bob.identityKey,
    signingKey: bob.signingKey,
    prekey: keys.prekey,
  });
  const opening = alice.crypto("encrypt", { session: started.session, text: "halo" });
  return { alice, bob, keys, session: opening.session, opening: opening.message };
}

function accept({ alice, bob, keys, opening }: ReturnType<typeof pair>) {
  return bob.crypto("acceptSession", {
    device: keys.device,
    identityKey: alice.identityKey,
    message: opening,
  });
}

function group() {
  const sender = device();
  const receiver = device();
  const made = sender.crypto("newGroup", {});
  const { key } = sender.crypto("exportGroup", { inbound: made.inbound });
  const opened = receiver.crypto("importGroup", { key });
  return { sender, receiver, made, opened };
}

/** Membalik satu bit pada byte ke-`at` dari belakang. */
function altered(text: string, at = 1) {
  const bytes = Buffer.from(text, "base64");
  const index = bytes.length - at;
  bytes[index] = (bytes[index] as number) ^ 1;
  return bytes.toString("base64").replace(/=+$/, "");
}

function rejects(code: string, action: () => unknown, ...secrets: string[]) {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CryptoError);
  const error = caught as CryptoError;
  expect(error.code).toBe(code);
  expect(error.message).toBe(`Enkripsi gagal: ${code}`);
  for (const secret of secrets) expect(`${error.message}\n${error.stack}`).not.toContain(secret);
}

describe("dua perangkat", () => {
  test("pesan pembuka lalu balasan dua arah", () => {
    const both = pair();
    const { alice, bob } = both;
    expect(both.opening.type).toBe(0);
    const accepted = accept(both);
    expect(accepted.text).toBe("halo");

    let a = both.session;
    let b = accepted.session;
    for (const text of ["satu", "Ünïcödé 中文 العربية", "👩‍👩‍👧 🎉", "", 'kutip " \\ \n \u0000']) {
      const sent = bob.crypto("encrypt", { session: b, text });
      const got = alice.crypto("decrypt", { session: a, message: sent.message });
      expect(got.text).toBe(text);
      const reply = alice.crypto("encrypt", { session: got.session, text });
      expect(reply.message.type).toBe(1);
      const back = bob.crypto("decrypt", { session: sent.session, message: reply.message });
      expect(back.text).toBe(text);
      a = reply.session;
      b = back.session;
    }
  });

  test("pesan kedua sampai lebih dulu", () => {
    const both = pair();
    const second = both.alice.crypto("encrypt", { session: both.session, text: "dua" });
    expect(second.message.type).toBe(0);
    const accepted = accept({ ...both, opening: second.message });
    expect(accepted.text).toBe("dua");
    const first = both.bob.crypto("decrypt", { session: accepted.session, message: both.opening });
    expect(first.text).toBe("halo");
  });

  test("balasan tidak berurutan", () => {
    const both = pair();
    const { session } = accept(both);
    const one = both.bob.crypto("encrypt", { session, text: "satu" });
    const two = both.bob.crypto("encrypt", { session: one.session, text: "dua" });
    const got = both.alice.crypto("decrypt", { session: both.session, message: two.message });
    expect(got.text).toBe("dua");
    const late = both.alice.crypto("decrypt", { session: got.session, message: one.message });
    expect(late.text).toBe("satu");
  });

  test("memulai dengan kunci cadangan", () => {
    const alice = device();
    const bob = device();
    const keys = published(bob.crypto, bob.device);
    const fallback = keys.fallbackKey as Prekey;
    expect(keys.prekeys.map(({ key }) => key)).not.toContain(fallback.key);
    const started = alice.crypto("startSession", {
      device: alice.device,
      identityKey: bob.identityKey,
      signingKey: bob.signingKey,
      prekey: fallback,
    });
    const sent = alice.crypto("encrypt", { session: started.session, text: "cadangan" });
    const accepted = bob.crypto("acceptSession", {
      device: keys.device,
      identityKey: alice.identityKey,
      message: sent.message,
    });
    expect(accepted.text).toBe("cadangan");
  });

  test("emoji yang terpotong separuh diganti", () => {
    const { sender, receiver, made, opened } = group();
    const { body } = sender.crypto("encryptGroup", { group: made.group, text: "a\ud800b" });
    const got = receiver.crypto("decryptGroup", { inbound: opened.inbound, body });
    expect(got.text).toBe("a\ufffdb");
  });
});

describe("addPrekeys", () => {
  const keysOf = (prekeys: Prekey[]) => prekeys.map(({ key }) => key).toSorted();

  test("diisi sampai count, yang belum dilaporkan ikut lagi", () => {
    const own = device();
    const add = (sealed: SealedDevice, count: number) =>
      own.crypto("addPrekeys", { device: sealed, count, fallback: false });
    const first = add(own.device, 5);
    expect(new Set(keysOf(first.prekeys)).size).toBe(5);
    expect(first.fallbackKey).toBeNull();
    const again = add(first.device, 5);
    expect(keysOf(again.prekeys)).toEqual(keysOf(first.prekeys));
    const more = add(again.device, 8);
    expect(more.prekeys).toHaveLength(8);
    expect(keysOf(more.prekeys)).toEqual(expect.arrayContaining(keysOf(first.prekeys)));
  });

  test("yang sudah dilaporkan tidak ikut lagi", () => {
    const own = device();
    const first = own.crypto("addPrekeys", { device: own.device, count: 5, fallback: true });
    const marked = own.crypto("markPrekeysPublished", { device: first.device });
    const next = own.crypto("addPrekeys", { device: marked.device, count: 5, fallback: false });
    expect(next.prekeys).toHaveLength(5);
    expect(next.fallbackKey).toBeNull();
    for (const key of keysOf(first.prekeys)) expect(keysOf(next.prekeys)).not.toContain(key);
  });
});

describe("grup", () => {
  test("kunci yang dibagikan belakangan tidak membuka pesan sebelumnya", () => {
    const { sender, receiver, made } = group();
    const one = sender.crypto("encryptGroup", { group: made.group, text: "satu" });
    const { key } = sender.crypto("exportGroup", { inbound: made.inbound, from: 1 });
    const two = sender.crypto("encryptGroup", { group: one.group, text: "dua" });
    const { inbound, id, firstIndex } = receiver.crypto("importGroup", { key });
    expect(id).toBe(made.id);
    expect(firstIndex).toBe(1);
    const open = (body: string) => receiver.crypto("decryptGroup", { inbound, body });
    expect(open(two.body)).toEqual({ text: "dua", index: 1 });
    rejects("undecryptable", () => open(one.body), key);
  });

  test("newGroup: pembuatnya bisa membuka semuanya, mulai dari 0", () => {
    const { crypto } = device();
    const made = crypto("newGroup", {});
    expect(made.firstIndex).toBe(0);
    expect(made).not.toHaveProperty("key");
    const { body } = crypto("encryptGroup", { group: made.group, text: "sendiri" });
    expect(crypto("decryptGroup", { inbound: made.inbound, body }).text).toBe("sendiri");
  });

  test("from lebih kecil dari yang dimiliki: dipakai yang dimiliki", () => {
    const { sender, receiver, made } = group();
    const { key } = sender.crypto("exportGroup", { inbound: made.inbound, from: 3 });
    const late = receiver.crypto("importGroup", { key });
    for (const from of [undefined, 0, 2]) {
      const again = receiver.crypto("exportGroup", {
        inbound: late.inbound,
        ...(from !== undefined && { from }),
      });
      expect(receiver.crypto("importGroup", { key: again.key }).firstIndex).toBe(3);
    }
    const further = receiver.crypto("exportGroup", { inbound: late.inbound, from: 7 });
    expect(receiver.crypto("importGroup", { key: further.key }).firstIndex).toBe(7);
  });

  test("id sama dan index naik", () => {
    const { sender, receiver, made, opened } = group();
    expect(opened.id).toBe(made.id);
    let current = made.group;
    const bodies = ["satu", "dua 🎉", "tiga"].map((text) => {
      const sent = sender.crypto("encryptGroup", { group: current, text });
      current = sent.group;
      return { text, body: sent.body };
    });
    for (const [index, { text, body }] of [...bodies.entries()].toReversed()) {
      const got = receiver.crypto("decryptGroup", { inbound: opened.inbound, body });
      expect(got).toEqual({ text, index });
    }
  });

  test("dibuka dua kali hasilnya sama, pemanggil yang mendeteksi ulangan", () => {
    const { sender, receiver, made, opened } = group();
    const { body } = sender.crypto("encryptGroup", { group: made.group, text: "sekali" });
    const open = () => receiver.crypto("decryptGroup", { inbound: opened.inbound, body });
    expect(open()).toEqual({ text: "sekali", index: 0 });
    expect(open()).toEqual({ text: "sekali", index: 0 });
  });
});

describe("ditolak", () => {
  test("kunci perangkat lain", () => {
    const { device: sealed, deviceKey } = device();
    const other = device();
    rejects(
      "invalid_device",
      () => other.crypto("addPrekeys", { device: sealed, count: 1, fallback: false }),
      deviceKey,
      other.deviceKey,
    );
    const { account } = owner();
    rejects("invalid_account", () => other.crypto("recoveryCode", { account }));
    const both = pair();
    rejects("invalid_session", () => other.crypto("encrypt", { session: both.session, text: "x" }));
    const { made, opened } = group();
    rejects("invalid_group", () => other.crypto("encryptGroup", { group: made.group, text: "x" }));
    rejects("invalid_group", () =>
      other.crypto("decryptGroup", { inbound: opened.inbound, body: "AAAA" }),
    );
  });

  test("jenis segel tertukar", () => {
    const { sender, receiver, made, opened } = group();
    rejects("invalid_group", () =>
      receiver.crypto("encryptGroup", { group: opened.inbound as never, text: "x" }),
    );
    rejects("invalid_group", () =>
      sender.crypto("decryptGroup", { inbound: made.group as never, body: "AAAA" }),
    );
    rejects("invalid_account", () =>
      sender.crypto("recoveryCode", { account: made.group as never }),
    );
    rejects("invalid_account", () =>
      sender.crypto("recoveryCode", { account: sender.device as never }),
    );
    rejects("invalid_device", () =>
      sender.crypto("markPrekeysPublished", { device: made.group as never }),
    );
    rejects("invalid_session", () =>
      sender.crypto("encrypt", { session: sender.device as never, text: "x" }),
    );
  });

  test("segel diubah atau terpotong", () => {
    const { crypto, device: sealed } = device();
    for (const broken of [altered(sealed), altered(sealed, 40), sealed.slice(0, 20), "", "!!"]) {
      rejects("invalid_device", () =>
        crypto("markPrekeysPublished", { device: broken as SealedDevice }),
      );
    }
  });

  test("pesan diubah", () => {
    const both = pair();
    const broken = { ...both.opening, body: altered(both.opening.body) };
    rejects("undecryptable", () => accept({ ...both, opening: broken }), "halo");

    const { session } = accept(both);
    const sent = both.bob.crypto("encrypt", { session, text: "rahasia" });
    rejects(
      "undecryptable",
      () =>
        both.alice.crypto("decrypt", {
          session: both.session,
          message: { ...sent.message, body: altered(sent.message.body) },
        }),
      "rahasia",
      both.alice.deviceKey,
    );

    const { sender, receiver, made, opened } = group();
    const { body } = sender.crypto("encryptGroup", { group: made.group, text: "rahasia" });
    rejects(
      "undecryptable",
      () => receiver.crypto("decryptGroup", { inbound: opened.inbound, body: altered(body) }),
      "rahasia",
      sender.crypto("exportGroup", { inbound: made.inbound }).key,
    );
  });

  test("pesan pembuka dipakai dua kali", () => {
    const both = pair();
    const { device: used } = accept(both);
    const keys = { ...both.keys, device: used };
    rejects("undecryptable", () => accept({ ...both, keys }), "halo");
  });

  test("pesan untuk orang lain", () => {
    const both = pair();
    const carol = device();
    const keys = published(carol.crypto, carol.device);
    rejects("undecryptable", () => accept({ ...both, bob: carol, keys }), "halo");

    const other = pair();
    rejects("undecryptable", () =>
      other.alice.crypto("decrypt", {
        session: other.session,
        message: accept(both) && both.opening,
      }),
    );
  });

  test("bukan pesan pembuka", () => {
    const both = pair();
    const { session } = accept(both);
    const { message } = both.bob.crypto("encrypt", { session, text: "balas" });
    rejects("not_an_opening_message", () => accept({ ...both, opening: message }), "balas");
  });

  test("base64 dan pesan rusak", () => {
    const both = pair();
    const broken: Envelope[] = [
      { type: 0, body: "!!bukan base64!!" },
      { type: 0, body: "AAAA" },
      { type: 7 as never, body: both.opening.body },
    ];
    for (const message of broken) {
      rejects("invalid_message", () => accept({ ...both, opening: message }));
    }
    const { receiver, opened } = group();
    rejects("invalid_message", () =>
      receiver.crypto("decryptGroup", { inbound: opened.inbound, body: "!!" }),
    );
    rejects("invalid_key", () => receiver.crypto("importGroup", { key: "!!kunci!!" }), "!!kunci!!");
  });

  test.each([
    ["kosong", ""],
    ["pendek", Buffer.alloc(31, 7).toString("base64").replace(/=+$/, "")],
    ["panjang", Buffer.alloc(33, 7).toString("base64").replace(/=+$/, "")],
    ["pakai =", Buffer.alloc(32, 7).toString("base64")],
    ["bukan base64", "!".repeat(43)],
  ])("kunci perangkat %s", (_, deviceKey) => {
    rejects(
      "invalid_device_key",
      () => createCrypto(run, deviceKey)("newDevice", {}),
      ...(deviceKey ? [deviceKey] : []),
    );
  });

  test("perintah tidak dikenal atau isian salah", () => {
    const { crypto, deviceKey } = device();
    rejects("invalid_request", () => crypto("hapus" as never, {} as never), deviceKey);
    rejects(
      "invalid_request",
      () => crypto("encrypt", { session: 1 as never, text: "rahasia" }),
      deviceKey,
      "rahasia",
    );
    expect(JSON.parse(run("bukan json"))).toEqual({ error: "invalid_request" });
  });

  test.each(["", "AAAA", "!!", "A".repeat(43)])("kunci publik %j", (key) => {
    const alice = device();
    const bob = device();
    const keys = published(bob.crypto, bob.device);
    rejects(
      "invalid_key",
      () =>
        alice.crypto("startSession", {
          device: alice.device,
          identityKey: key,
          signingKey: bob.signingKey,
          prekey: keys.prekey,
        }),
      alice.deviceKey,
    );
  });

  test("tanda tangan kunci sekali pakai salah", () => {
    const alice = device();
    const bob = device();
    const carol = device();
    const keys = published(bob.crypto, bob.device);
    const [one, two] = keys.prekeys as [Prekey, Prekey];
    const cases: [string, Prekey][] = [
      [bob.signingKey, { ...one, signature: altered(one.signature) }],
      [bob.signingKey, { ...one, signature: "!!" }],
      [bob.signingKey, { ...one, key: two.key }],
      [bob.signingKey, { ...one, signature: two.signature }],
      [bob.signingKey, published(carol.crypto, carol.device).prekey],
      [carol.signingKey, one],
    ];
    for (const [signingKey, prekey] of cases) {
      rejects("invalid_signature", () =>
        alice.crypto("startSession", {
          device: alice.device,
          identityKey: bob.identityKey,
          signingKey,
          prekey,
        }),
      );
    }
  });
});

describe("akun", () => {
  test("kode pemulihan memulihkan kunci yang sama", () => {
    const first = owner();
    const { code } = first.crypto("recoveryCode", { account: first.account });
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    const second = device();
    const restored = second.crypto("restoreAccount", { code });
    expect(restored.accountKey).toBe(first.accountKey);
    expect(second.crypto("recoveryCode", { account: restored.account }).code).toBe(code);
  });

  test("huruf kecil, spasi, dan huruf yang mirip diterima", () => {
    const { crypto } = device();
    const code = "0101-ABCD-EFGH-JKMN-PQRS-TVWX-YZ23-4567";
    const { accountKey } = crypto("restoreAccount", { code });
    for (const typed of [
      code.toLowerCase(),
      code.replaceAll("-", " "),
      code.replaceAll("-", ""),
      code.replaceAll("0", "O").replaceAll("1", "I"),
      code.replaceAll("0", "o").replaceAll("1", "l"),
      code.replaceAll("1", "L"),
    ]) {
      expect(crypto("restoreAccount", { code: typed }).accountKey).toBe(accountKey);
    }
    for (const at of [0, code.length - 1]) {
      const other = `${code.slice(0, at)}8${code.slice(at + 1)}`;
      expect(crypto("restoreAccount", { code: other }).accountKey).not.toBe(accountKey);
    }
  });

  test.each([
    ["kosong", ""],
    ["terlalu pendek", "0101-ABCD"],
    ["terlalu panjang", "0".repeat(33)],
    ["memakai U", `U${"0".repeat(31)}`],
    ["bukan huruf Latin", `é${"0".repeat(31)}`],
  ])("kode %s ditolak", (_, code) => {
    rejects("invalid_code", () => device().crypto("restoreAccount", { code }));
  });

  function certified() {
    const own = owner();
    const claim: DeviceClaim = {
      userId: 'budi "👋"',
      deviceId: "hp-1",
      identityKey: own.identityKey,
      signingKey: own.signingKey,
    };
    const { certificate } = own.crypto("certifyDevice", { ...claim, account: own.account });
    return { own, signed: { ...claim, accountKey: own.accountKey, certificate } };
  }

  test("sertifikat perangkat sah, dan tidak sah kalau ada yang diubah", () => {
    const { own, signed } = certified();
    const other = owner();
    const isValid = (claim: typeof signed) => own.crypto("verifyDevice", claim).isValid;
    expect(isValid(signed)).toBe(true);
    for (const change of [
      { userId: "ani" },
      { deviceId: "hp-2" },
      { identityKey: other.identityKey },
      { signingKey: other.signingKey },
      { accountKey: other.accountKey },
      { certificate: altered(signed.certificate) },
      { certificate: "!!" },
    ]) {
      expect(isValid({ ...signed, ...change }), Object.keys(change)[0]).toBe(false);
    }
  });

  test("sertifikat cocok dengan Ed25519 dari node:crypto", () => {
    const { userId, deviceId, identityKey, signingKey, accountKey, certificate } =
      certified().signed;
    const key = createPublicKey({
      format: "jwk",
      key: {
        kty: "OKP",
        crv: "Ed25519",
        x: Buffer.from(accountKey, "base64").toString("base64url"),
      },
    });
    const statement = JSON.stringify([
      "chatara device v1",
      userId,
      deviceId,
      identityKey,
      signingKey,
    ]);
    const signature = Buffer.from(certificate, "base64");
    expect(verify(null, Buffer.from(statement), key, signature)).toBe(true);
  });

  test("kunci akun dikirim ke perangkat baru, sekali saja", () => {
    const old = owner();
    const fresh = device();
    const keys = published(fresh.crypto, fresh.device);
    const { message } = old.crypto("shareAccount", {
      account: old.account,
      device: old.device,
      identityKey: fresh.identityKey,
      prekey: keys.prekey.key,
    });
    const input = { identityKey: old.identityKey, message };
    const accepted = fresh.crypto("acceptAccount", { ...input, device: keys.device });
    expect(accepted.accountKey).toBe(old.accountKey);
    expect(fresh.crypto("recoveryCode", { account: accepted.account }).code).toBe(
      old.crypto("recoveryCode", { account: old.account }).code,
    );
    rejects("undecryptable", () =>
      fresh.crypto("acceptAccount", { ...input, device: accepted.device }),
    );
    const other = device();
    const otherKeys = published(other.crypto, other.device);
    rejects("undecryptable", () =>
      other.crypto("acceptAccount", { ...input, device: otherKeys.device }),
    );
  });

  test("cadangan dibuka akun yang dipulihkan, lalu riwayatnya terbaca", () => {
    const { sender, receiver, made, opened } = group();
    const { body } = sender.crypto("encryptGroup", { group: made.group, text: "riwayat" });
    const { account } = receiver.crypto("newAccount", {});
    const { code } = receiver.crypto("recoveryCode", { account });
    const { key } = receiver.crypto("exportGroup", { inbound: opened.inbound });
    const backup = receiver.crypto("sealBackup", { account, id: made.id, text: key });
    expect(backup.body).not.toContain(key);

    const fresh = device();
    const restored = fresh.crypto("restoreAccount", { code });
    const open = (change: object) =>
      fresh.crypto("openBackup", {
        account: restored.account,
        id: made.id,
        body: backup.body,
        ...change,
      });
    const imported = fresh.crypto("importGroup", { key: open({}).text });
    expect(imported.id).toBe(made.id);
    expect(fresh.crypto("decryptGroup", { inbound: imported.inbound, body })).toEqual({
      text: "riwayat",
      index: 0,
    });
    rejects("undecryptable", () => open({ id: "lain" }), key, code);
    rejects("undecryptable", () => open({ account: fresh.crypto("newAccount", {}).account }));
    rejects("undecryptable", () => open({ body: altered(backup.body) }), key);
    rejects("invalid_key", () => fresh.crypto("importGroup", { key: "!!" }));
  });

  test("angka keamanan", () => {
    const { crypto } = device();
    const person = (userId: string) => ({
      userId,
      accountKey: crypto("newAccount", {}).accountKey,
    });
    const [ani, budi, cici] = [person("ani"), person("budi"), person("cici")];
    const codeOf = (a: typeof ani, b: typeof ani) =>
      crypto("securityCode", { people: [a, b] }).code;
    const start = performance.now();
    const code = codeOf(ani, budi);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(code).toMatch(/^\d{60}$/);
    expect(codeOf(budi, ani)).toBe(code);
    expect(codeOf(ani, { ...budi, userId: "budi2" })).not.toBe(code);
    expect(codeOf(ani, { ...budi, accountKey: cici.accountKey })).not.toBe(code);
    expect(codeOf({ ...ani, accountKey: cici.accountKey }, budi)).not.toBe(code);
    rejects("invalid_key", () => codeOf(ani, { ...budi, accountKey: "!!" }));
  });
});

describe("segel", () => {
  test("selalu berbeda dan tidak memuat kunci", () => {
    const own = owner();
    const { crypto, identityKey } = own;
    const once = crypto("markPrekeysPublished", { device: own.device }).device;
    const twice = crypto("markPrekeysPublished", { device: own.device }).device;
    expect(once).not.toBe(twice);

    const { code } = crypto("recoveryCode", { account: own.account });
    const account = crypto("restoreAccount", { code }).account;
    expect(account).not.toBe(own.account);
    expect(Buffer.from(account, "base64").includes(code)).toBe(false);

    const { inbound } = crypto("newGroup", {});
    const { key } = crypto("exportGroup", { inbound });
    const first = crypto("importGroup", { key }).inbound;
    const second = crypto("importGroup", { key }).inbound;
    expect(first).not.toBe(second);

    const ratchet = Buffer.from(key, "base64").subarray(5, 37);
    for (const sealed of [own.device, once, twice, first, second]) {
      const bytes = Buffer.from(sealed, "base64");
      expect(sealed).not.toContain(identityKey);
      expect(sealed).not.toContain(key);
      expect(bytes.includes(identityKey)).toBe(false);
      expect(bytes.includes(Buffer.from(identityKey, "base64"))).toBe(false);
      expect(bytes.includes(ratchet)).toBe(false);
    }
  });
});

const CHUNK = 65_536;
const SEALED_CHUNK = CHUNK + 16;
const MIB = 1024 * 1024;

const newFileKey = () => randomBytes(32).toString("base64").replace(/=+$/, "");
async function seal(file: Blob, key = newFileKey()) {
  return { key, ...(await library.sealFile(file, key)) };
}
const fileOf = (size: number) => new Blob([randomBytes(size)], { type: "image/png" });
const bytesOf = async (blob: Blob) => Buffer.from(await blob.arrayBuffer());
const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("base64").replace(/=+$/, "");

describe("file", () => {
  test.each([1, CHUNK - 1, CHUNK, CHUNK + 1, MIB, MIB + 1, 3_000_000])(
    "%i byte utuh bolak-balik",
    async (size) => {
      const file = fileOf(size);
      const { sealed, key, digest } = await seal(file);
      expect(sealed.size).toBe(size + 16 * Math.ceil(size / CHUNK));
      expect(digest).toBe(sha256(await bytesOf(sealed)));
      const opened = await library.openFile(sealed, { key, digest });
      // Jenisnya tidak ikut, baik yang diunggah maupun yang dibuka.
      expect([sealed.type, opened.type]).toEqual(["", ""]);
      expect((await bytesOf(opened)).equals(await bytesOf(file))).toBe(true);
    },
  );

  // Android (`files::convert`) selalu menulis satu potongan, juga untuk file kosong.
  test("file kosong tetap terkunci sebagai satu potongan", async () => {
    const { sealed, key, digest } = await seal(new Blob([]));
    expect((await library.openFile(sealed, { key, digest })).size).toBe(0);
    expect(sealed.size).toBe(16);
  });

  test("kunci dan isi sama: hasilnya sama persis", async () => {
    const file = fileOf(MIB + 1);
    const first = await seal(file);
    const second = await seal(file, first.key);
    expect(second.digest).toBe(first.digest);
    expect((await bytesOf(first.sealed)).equals(await bytesOf(second.sealed))).toBe(true);
    expect(await library.sealFile(file, first.key)).not.toHaveProperty("key");
  });

  test.each(["!!", "", "A".repeat(42), "A".repeat(47)])(
    "kunci %j ditolak saat mengunci",
    async (key) => {
      await expect(library.sealFile(new Blob(["abc"]), key)).rejects.toMatchObject({
        code: "invalid_key",
      });
    },
  );

  test("kunci lain hasilnya berbeda", async () => {
    const file = fileOf(100);
    const first = await seal(file);
    const second = await seal(file);
    expect(second.digest).not.toBe(first.digest);
    expect((await bytesOf(first.sealed)).equals(await bytesOf(second.sealed))).toBe(false);
  });

  async function refused(sealed: Blob, secret: { key: string; digest: string }) {
    const error = await library.openFile(sealed, secret).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CryptoError);
    expect((error as CryptoError).code).toBe("undecryptable");
    expect((error as CryptoError).message).not.toContain(secret.key);
  }

  const flipped = (bytes: Buffer, at: number) => {
    const copy = Buffer.from(bytes);
    copy[at] = (copy[at] as number) ^ 1;
    return copy;
  };
  const chunk = (bytes: Buffer, at: number) =>
    bytes.subarray(at * SEALED_CHUNK, (at + 1) * SEALED_CHUNK);

  test.each<[string, (bytes: Buffer) => Buffer]>([
    ["byte potongan pertama dibalik", (bytes) => flipped(bytes, 0)],
    ["byte potongan terakhir dibalik", (bytes) => flipped(bytes, bytes.length - 1)],
    ["kurang satu byte", (bytes) => bytes.subarray(0, -1)],
    ["terpotong di batas potongan", (bytes) => bytes.subarray(0, 2 * SEALED_CHUNK)],
    ["terpotong di batas sekali muat", (bytes) => bytes.subarray(0, 16 * SEALED_CHUNK)],
    [
      "dua potongan tertukar",
      (bytes) =>
        Buffer.concat([chunk(bytes, 1), chunk(bytes, 0), bytes.subarray(2 * SEALED_CHUNK)]),
    ],
    ["potongan tambahan", (bytes) => Buffer.concat([bytes, chunk(bytes, 0)])],
  ])("%s", async (_, change) => {
    const { sealed, key, digest } = await seal(fileOf(MIB + 1));
    const changed = change(await bytesOf(sealed));
    await refused(new Blob([new Uint8Array(changed)]), { key, digest });
    // Pengirim bisa menghitung sidik jari baru, jadi potongannya sendiri harus ketahuan.
    await refused(new Blob([new Uint8Array(changed)]), { key, digest: sha256(changed) });
  });

  test("kunci atau sidik jari lain", async () => {
    const { sealed, key, digest } = await seal(fileOf(1000));
    const other = await seal(fileOf(1000));
    await refused(sealed, { key: other.key, digest });
    await refused(sealed, { key, digest: other.digest });
  });
});

describe("createFileCrypto", () => {
  test("mengirim perintah dengan kunci perangkat, dan kesalahannya diteruskan", async () => {
    const native = vi.fn(async (_request: string) => '{"digest":"abc"}');
    const files = createFileCrypto(native, "kunci-perangkat");
    const input = { source: "/a", target: "/b", key: "k" };
    expect(await files("sealFile", input)).toEqual({ digest: "abc" });
    expect(JSON.parse(native.mock.calls[0]?.[0] ?? "")).toEqual({
      ...input,
      do: "sealFile",
      deviceKey: "kunci-perangkat",
    });
    native.mockResolvedValueOnce('{"error":"undecryptable"}');
    await expect(files("openFile", { ...input, digest: "abc" })).rejects.toMatchObject({
      code: "undecryptable",
    });
  });
});

describe("loadCrypto", () => {
  async function loaded() {
    const spy = vi.spyOn(WebAssembly, "instantiate");
    const own = await loadCrypto(wasm);
    const imports = spy.mock.calls[0]?.[1] as {
      chatara: { random(start: number, length: number): void };
    };
    const source = (await spy.mock.results[0]?.value) as unknown as {
      instance: WebAssembly.Instance;
    };
    spy.mockRestore();
    const exports = source.instance.exports as {
      memory: WebAssembly.Memory;
      allocate(length: number): number;
      release(start: number, length: number): void;
    };
    return { library: own, random: imports.chatara.random, ...exports };
  }

  test("teks 100.000 karakter", () => {
    const both = pair();
    const text = "a€😀 ".repeat(20_000);
    const sent = both.alice.crypto("encrypt", { session: both.session, text });
    const accepted = accept({ ...both, opening: sent.message });
    expect(accepted.text).toBe(text);
  });

  test("memori tidak terus membesar", async () => {
    const own = await loaded();
    const crypto = createCrypto(own.library.run, newKey());
    let { group: current } = crypto("newGroup", {});
    const text = "x".repeat(20_000);
    const send = (times: number) => {
      for (let i = 0; i < times; i++) {
        current = crypto("encryptGroup", { group: current, text }).group;
      }
    };
    send(20);
    const size = own.memory.buffer.byteLength;
    send(300);
    expect(own.memory.buffer.byteLength).toBe(size);
  });

  test("memori tidak terus membesar setelah 50 file", async () => {
    const own = await loaded();
    const file = fileOf(MIB);
    const seal = async (times: number) => {
      for (let i = 0; i < times; i++) await own.library.sealFile(file, newFileKey());
    };
    await seal(3);
    const size = own.memory.buffer.byteLength;
    await seal(50);
    expect(own.memory.buffer.byteLength).toBe(size);
  });

  test("random lebih dari 65.536 byte", async () => {
    const own = await loaded();
    const length = 200_000;
    const start = own.allocate(length) >>> 0;
    new Uint8Array(own.memory.buffer, start, length).fill(0);
    own.random(start, length);
    const bytes = new Uint8Array(own.memory.buffer, start, length);
    for (let at = 0; at < length; at += 50_000) {
      expect(bytes.subarray(at, at + 50_000).some((byte) => byte !== 0)).toBe(true);
    }
    own.release(start, length);
  });
});

test.each(["!!", "", "A".repeat(42), "A".repeat(47)])("kunci file %j ditolak", async (key) => {
  const { sealed, digest } = await seal(new Blob(["abc"]));
  await expect(library.openFile(sealed, { key, digest })).rejects.toMatchObject({
    code: "invalid_key",
  });
});
