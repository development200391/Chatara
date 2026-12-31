/// <reference types="node" />
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { CryptoError, createCrypto, type DeviceCrypto, type Envelope } from "../src/index.ts";
import { loadCrypto } from "../src/web.ts";

const wasm = readFileSync(new URL("../lib/crypto.wasm", import.meta.url));
const newKey = () => randomBytes(32).toString("base64").replace(/=+$/, "");

let run: (request: string) => string;
beforeAll(async () => {
  run = await loadCrypto(wasm);
});

function device() {
  const deviceKey = newKey();
  const crypto = createCrypto(run, deviceKey);
  return { deviceKey, crypto, ...crypto("newAccount", {}) };
}

function published(crypto: DeviceCrypto, account: ReturnType<typeof device>["account"]) {
  const added = crypto("addPrekeys", { account, count: 3, fallback: true });
  const marked = crypto("markPrekeysPublished", { account: added.account });
  return { ...added, account: marked.account, prekey: added.prekeys[0] as string };
}

function pair() {
  const alice = device();
  const bob = device();
  const keys = published(bob.crypto, bob.account);
  const started = alice.crypto("startSession", {
    account: alice.account,
    identityKey: bob.identityKey,
    prekey: keys.prekey,
  });
  const opening = alice.crypto("encrypt", { session: started.session, text: "halo" });
  return { alice, bob, keys, session: opening.session, opening: opening.message };
}

function accept({ alice, bob, keys, opening }: ReturnType<typeof pair>) {
  return bob.crypto("acceptSession", {
    account: keys.account,
    identityKey: alice.identityKey,
    message: opening,
  });
}

function group() {
  const sender = device();
  const receiver = device();
  const made = sender.crypto("newGroup", {});
  const opened = receiver.crypto("openGroup", { key: made.key });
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
    const keys = published(bob.crypto, bob.account);
    expect(keys.fallbackKey).toEqual(expect.any(String));
    expect(keys.prekeys).not.toContain(keys.fallbackKey);
    const started = alice.crypto("startSession", {
      account: alice.account,
      identityKey: bob.identityKey,
      prekey: keys.fallbackKey as string,
    });
    const sent = alice.crypto("encrypt", { session: started.session, text: "cadangan" });
    const accepted = bob.crypto("acceptSession", {
      account: keys.account,
      identityKey: alice.identityKey,
      message: sent.message,
    });
    expect(accepted.text).toBe("cadangan");
  });
});

describe("addPrekeys", () => {
  test("diisi sampai count, yang belum dilaporkan ikut lagi", () => {
    const { crypto, account } = device();
    const first = crypto("addPrekeys", { account, count: 5, fallback: false });
    expect(new Set(first.prekeys).size).toBe(5);
    expect(first.fallbackKey).toBeNull();
    const again = crypto("addPrekeys", { account: first.account, count: 5, fallback: false });
    expect(again.prekeys.toSorted()).toEqual(first.prekeys.toSorted());
    const more = crypto("addPrekeys", { account: again.account, count: 8, fallback: false });
    expect(more.prekeys).toHaveLength(8);
    expect(more.prekeys).toEqual(expect.arrayContaining(first.prekeys));
  });

  test("yang sudah dilaporkan tidak ikut lagi", () => {
    const { crypto, account } = device();
    const first = crypto("addPrekeys", { account, count: 5, fallback: true });
    const marked = crypto("markPrekeysPublished", { account: first.account });
    const next = crypto("addPrekeys", { account: marked.account, count: 5, fallback: false });
    expect(next.prekeys).toHaveLength(5);
    expect(next.fallbackKey).toBeNull();
    for (const key of first.prekeys) expect(next.prekeys).not.toContain(key);
  });
});

describe("grup", () => {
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
    const { account, deviceKey } = device();
    const other = device();
    rejects(
      "invalid_account",
      () => other.crypto("sign", { account, message: "rahasia" }),
      deviceKey,
      other.deviceKey,
      "rahasia",
    );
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
      sender.crypto("sign", { account: made.group as never, message: "x" }),
    );
    rejects("invalid_session", () =>
      sender.crypto("encrypt", { session: sender.account as never, text: "x" }),
    );
  });

  test("segel diubah atau terpotong", () => {
    const { crypto, account } = device();
    for (const broken of [altered(account), altered(account, 40), account.slice(0, 20), "", "!!"]) {
      rejects("invalid_account", () =>
        crypto("sign", { account: broken as typeof account, message: "x" }),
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
      made.key,
    );
  });

  test("pesan pembuka dipakai dua kali", () => {
    const both = pair();
    const { account } = accept(both);
    rejects("undecryptable", () => accept({ ...both, keys: { ...both.keys, account } }), "halo");
  });

  test("pesan untuk orang lain", () => {
    const both = pair();
    const carol = device();
    const keys = published(carol.crypto, carol.account);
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
      { type: 7, body: both.opening.body },
    ];
    for (const message of broken) {
      rejects("invalid_message", () => accept({ ...both, opening: message }));
    }
    const { receiver, opened } = group();
    rejects("invalid_message", () =>
      receiver.crypto("decryptGroup", { inbound: opened.inbound, body: "!!" }),
    );
    rejects("invalid_key", () => receiver.crypto("openGroup", { key: "!!kunci!!" }), "!!kunci!!");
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
      () => createCrypto(run, deviceKey)("newAccount", {}),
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
    const keys = published(bob.crypto, bob.account);
    const start = (identityKey: string, prekey: string) => () =>
      alice.crypto("startSession", { account: alice.account, identityKey, prekey });
    rejects("invalid_key", start(key, keys.prekey), alice.deviceKey);
    rejects("invalid_key", start(bob.identityKey, key), alice.deviceKey);
  });
});

describe("tanda tangan", () => {
  test("hanya benar untuk pesan dan kunci yang sama", () => {
    const signer = device();
    const other = device();
    const message = "halo 👋";
    const { signature } = signer.crypto("sign", { account: signer.account, message });
    const verify = (signingKey: string, text: string, signed: string) =>
      other.crypto("verify", { signingKey, message: text, signature: signed }).isValid;
    expect(verify(signer.signingKey, message, signature)).toBe(true);
    expect(verify(signer.signingKey, "halo", signature)).toBe(false);
    expect(verify(other.signingKey, message, signature)).toBe(false);
    expect(verify(signer.signingKey, message, altered(signature))).toBe(false);
    expect(verify(signer.signingKey, message, "!!sampah")).toBe(false);
    expect(verify("sampah", message, signature)).toBe(false);
  });
});

describe("segel", () => {
  test("selalu berbeda dan tidak memuat kunci", () => {
    const { crypto, account, identityKey } = device();
    const once = crypto("markPrekeysPublished", { account }).account;
    const twice = crypto("markPrekeysPublished", { account }).account;
    expect(once).not.toBe(twice);

    const { key } = crypto("newGroup", {});
    const first = crypto("openGroup", { key }).inbound;
    const second = crypto("openGroup", { key }).inbound;
    expect(first).not.toBe(second);

    const ratchet = Buffer.from(key, "base64").subarray(5, 37);
    for (const sealed of [account, once, twice, first, second]) {
      const bytes = Buffer.from(sealed, "base64");
      expect(sealed).not.toContain(identityKey);
      expect(sealed).not.toContain(key);
      expect(bytes.includes(identityKey)).toBe(false);
      expect(bytes.includes(Buffer.from(identityKey, "base64"))).toBe(false);
      expect(bytes.includes(ratchet)).toBe(false);
    }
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
    return { run: own, random: imports.chatara.random, ...exports };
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
    const crypto = createCrypto(own.run, newKey());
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

test("emoji yang terpotong separuh tetap bisa dikirim", () => {
  const { crypto } = device();
  const { group, key } = crypto("newGroup", {});
  const { body } = crypto("encryptGroup", { group, text: `potong ${"👋".slice(0, 1)} utuh 👋` });
  const { inbound } = crypto("openGroup", { key });
  expect(crypto("decryptGroup", { inbound, body }).text).toBe("potong \uFFFD utuh 👋");
});
