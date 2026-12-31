import type { InboxItem, KeyBackup, Message, Prekey } from "@chatara/shared";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiFailure } from "../src/api.ts";
import { packText } from "../src/text.ts";
import { acceptChangedPeople, hasOldKey, listChangedPeople } from "../src/trust.ts";
import {
  another,
  couple,
  type Device,
  draftOf,
  fakeServer,
  groupOf,
  makeDevice,
  person,
  type Registered,
  read,
  type Server,
  send,
  sentBy,
  sentTo,
  settled,
} from "./devices.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("saling mengirim", () => {
  test("dua orang bolak-balik, semua perangkat bisa membuka, server tidak melihat isinya", async () => {
    const { server, ani, budi, chat } = await couple();
    const aniLain = await another(server, ani);
    const budiLain = await another(server, budi);

    const one = await send(server, ani, chat, "rahasia-satu");
    for (const each of [ani, aniLain, budi, budiLain]) {
      expect(await read(each, one)).toEqual(["rahasia-satu"]);
    }
    const two = await send(server, budiLain, chat, "rahasia-dua");
    for (const each of [ani, aniLain, budi, budiLain]) {
      expect(await read(each, two)).toEqual(["rahasia-dua"]);
    }
    await ani.cipher.saveBackups();
    await budi.cipher.saveBackups();

    const all = server.state.log.join("\n");
    expect(all).not.toContain("rahasia");
    expect(all).not.toContain(Buffer.from("rahasia-satu").toString("base64").slice(0, 12));
  });

  test("tiga orang dalam grup", async () => {
    const server = fakeServer();
    const [ani, budi, cici] = [await person(server), await person(server), await person(server)];
    const chat = server.open(ani, budi, cici);
    for (const from of [ani, budi, cici]) {
      const message = await send(server, from, chat, `halo ${from.userId}`);
      for (const each of [ani, budi, cici]) {
        expect(await read(each, message)).toEqual([`halo ${from.userId}`]);
      }
    }
    expect(server.state.log.join("\n")).not.toContain("halo ");
  });

  test("delete terkunci, dan terbuka tanpa isi", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    const gone = await send(server, ani, chat, "", { kind: "delete", targetId: one.id });
    expect(gone.payload).not.toBe("");
    const [opened] = await budi.cipher.open([gone]);
    expect(opened).toMatchObject({ enc: 0, payload: "" });
  });
});

describe("kunci percakapan", () => {
  test("dipakai ulang, lalu diganti setelah 100 pesan", async () => {
    const { server, ani, budi, chat } = await couple();
    const messages: Message[] = [];
    for (let i = 0; i < 101; i++) messages.push(await send(server, ani, chat, `${i}`));

    expect(new Set(messages.slice(0, 100).map(groupOf)).size).toBe(1);
    expect(groupOf(messages[100] as Message)).not.toBe(groupOf(messages[0] as Message));
    // Satu kiriman untuk setiap kunci.
    expect(sentBy(server, ani)).toBe(2);
    expect(await read(budi, ...messages)).toEqual(messages.map((_, i) => `${i}`));
  });

  test("diganti setelah 7 hari", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.UTC(2026, 0, 1);
    vi.setSystemTime(start);
    const { server, ani, budi, chat } = await couple();
    const week = 7 * 24 * 60 * 60 * 1000;
    const one = await send(server, ani, chat, "satu");
    vi.setSystemTime(start + week - 1);
    const two = await send(server, ani, chat, "dua");
    vi.setSystemTime(start + week);
    const three = await send(server, ani, chat, "tiga");

    expect(groupOf(two)).toBe(groupOf(one));
    expect(groupOf(three)).not.toBe(groupOf(one));
    expect(await read(budi, one, two, three)).toEqual(["satu", "dua", "tiga"]);
  });

  test.each<[string, (server: Server, gone: Device) => void]>([
    ["perangkat keluar", (server, gone) => server.state.devices.delete(gone.deviceId)],
    [
      "anggota keluar",
      (server, gone) => {
        for (const all of server.state.conversations.values()) all.delete(gone.userId);
      },
    ],
  ])("%s: diganti, dan yang keluar tidak bisa membuka", async (name, leave) => {
    const { server, ani, budi, chat } = await couple();
    const gone = name === "perangkat keluar" ? await another(server, budi) : await person(server);
    server.members(chat).add(gone.userId);
    const one = await send(server, ani, chat, "satu");
    expect(await read(gone, one)).toEqual(["satu"]);
    const before = sentTo(server, gone);

    leave(server, gone);
    const two = await send(server, ani, chat, "dua");
    expect(groupOf(two)).not.toBe(groupOf(one));
    expect(sentTo(server, gone)).toBe(before);
    expect(await read(budi, two)).toEqual(["dua"]);
    // Kuncinya tidak ada padanya. Yang diminta pun tidak dijawab.
    gone.cipher.forgetRoster(chat);
    const [opened] = await gone.cipher.open([two]);
    expect(opened?.enc).toBe(1);
    await gone.memory.store.exclusive(async () => {});
    await ani.cipher.receiveKeys();
    await budi.cipher.receiveKeys();
    await gone.cipher.receiveKeys();
    expect((await gone.cipher.open([two]))[0]?.enc).toBe(1);
  });

  test("kunci akun anggota berubah: diganti", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    expect(await read(budi, one)).toEqual(["satu"]);
    const old = await another(server, budi);
    await budi.keyring.reset();

    const two = await send(server, ani, chat, "dua");
    expect(groupOf(two)).not.toBe(groupOf(one));
    expect(await read(budi, two)).toEqual(["dua"]);
    expect((await old.cipher.open([two]))[0]?.enc).toBe(1);
    await settled(old);
  });

  test("anggota baru tidak bisa membuka yang lama, juga setelah memintanya", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "lama");
    expect(await read(budi, one)).toEqual(["lama"]);

    const cici = await person(server);
    server.members(chat).add(cici.userId);
    const two = await send(server, ani, chat, "baru");
    expect(groupOf(two)).toBe(groupOf(one));
    expect(await read(cici, two)).toEqual(["baru"]);

    const asked = sentBy(server, cici);
    expect(await read(cici, one)).toEqual([null]);
    expect(sentBy(server, cici)).toBeGreaterThan(asked);
    const answered = sentBy(server, ani);
    await ani.cipher.receiveKeys();
    // Dijawab, tetapi hanya mulai dari saat ia masuk.
    expect(sentBy(server, ani)).toBe(answered + 1);
    await cici.cipher.receiveKeys();
    expect(await read(cici, one, two)).toEqual([null, "baru"]);
  });
});

describe("server jahat", () => {
  test.each<[string, (message: Message) => Partial<Message>]>([
    ["id", () => ({ id: crypto.randomUUID() })],
    ["conversationId", () => ({ conversationId: crypto.randomUUID() })],
    ["senderId", () => ({ senderId: crypto.randomUUID() })],
    ["kind", () => ({ kind: "edit" })],
    ["kind menjadi delete", () => ({ kind: "delete" })],
    ["targetId", () => ({ targetId: crypto.randomUUID() })],
    ["isi teks dengan enc 0", () => ({ enc: 0, payload: packText("palsu") })],
    ["jenis system tetapi terkunci", () => ({ kind: "system" })],
    ["isi bukan bentuk yang dikenal", () => ({ payload: "palsu" })],
  ])("%s diubah: tetap terkunci", async (_name, change) => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "asli");
    const changed = { ...one, ...change(one) };
    const [opened] = await budi.cipher.open([changed]);
    expect(opened).toEqual({ ...changed, enc: 1 });
    await settled(budi);
    expect(await read(budi, one)).toEqual(["asli"]);
  });

  test.each<[string, Partial<Message>]>([
    ["sasaran diganti", { targetId: crypto.randomUUID() }],
    ["menjadi teks", { kind: "text" }],
    ["tanpa kunci", { enc: 0, payload: "" }],
  ])("delete %s: tidak berlaku", async (_name, change) => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    const gone = await send(server, ani, chat, "", { kind: "delete", targetId: one.id });
    const [opened] = await budi.cipher.open([{ ...gone, ...change }]);
    expect(opened?.enc).toBe(1);
    await settled(budi);
  });

  test("perangkat bertanda tangan palsu tidak dikirimi kunci", async () => {
    const { server, ani, budi, chat } = await couple();
    const eve = await person(server);
    const stolen = server.state.devices.get(eve.deviceId) as Registered;
    const account = server.state.accounts.get(budi.userId) as string;
    const fake = crypto.randomUUID();
    server.state.devices.set(fake, { ...stolen, userId: budi.userId, accountKey: account });

    const one = await send(server, ani, chat, "satu");
    expect(server.state.envelopes.map(({ to }) => to)).toEqual([budi.deviceId]);
    expect(await read(budi, one)).toEqual(["satu"]);
  });

  test("orang yang tidak ada di daftar anggota: gagal, lalu berhasil setelah benar", async () => {
    const { server, ani, budi, chat } = await couple();
    const eve = await person(server);
    server.members(chat).add(eve.userId);
    const draft = draftOf(ani, chat, "satu");
    await expect(ani.cipher.seal(draft, [ani.userId, budi.userId])).rejects.toThrow("Anggotanya");
    expect(server.state.envelopes).toEqual([]);

    server.members(chat).delete(eve.userId);
    const one = await send(server, ani, chat, "dua");
    expect(sentTo(server, eve)).toBe(0);
    expect(await read(budi, one)).toEqual(["dua"]);
  });

  test("kunci sekali pakai ditukar: perangkat itu dilewati, dan dikirimi lagi nanti", async () => {
    const { server, ani, budi, chat } = await couple();
    const eve = await person(server);
    const target = server.state.devices.get(budi.deviceId) as Registered;
    const { prekeys, fallback } = target;
    target.prekeys = [...(server.state.devices.get(eve.deviceId) as Registered).prekeys];

    await send(server, ani, chat, "satu");
    expect(server.state.envelopes).toEqual([]);

    target.prekeys = prekeys;
    target.fallback = fallback as Prekey;
    const two = await send(server, ani, chat, "dua");
    expect(await read(budi, two)).toEqual(["dua"]);
  });

  test("kiriman diaku dari orang lain: kuncinya tidak diterima", async () => {
    const { server, ani, budi, chat } = await couple();
    const eve = await person(server);
    const one = await send(server, ani, chat, "satu");
    const [item] = server.state.inbox.get(budi.deviceId) as [InboxItem];
    const fake = server.state.devices.get(eve.deviceId) as Registered;
    const { identityKey, signingKey, certificate, accountKey } = fake;
    item.sender = {
      userId: eve.userId,
      deviceId: eve.deviceId,
      identityKey,
      signingKey,
      certificate,
      accountKey,
    };
    expect(await read(budi, one)).toEqual([null]);
    expect(server.state.inbox.get(budi.deviceId)).toEqual([]);
  });

  test("nama pengirim di kiriman diganti, perangkatnya tetap: ditolak", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    const [item] = server.state.inbox.get(budi.deviceId) as [InboxItem];
    item.sender = { ...item.sender, userId: crypto.randomUUID() };
    expect(await read(budi, one)).toEqual([null]);
  });

  test("anggota mengirim kunci atas nama orang lain: pesan palsunya tidak terbuka", async () => {
    const server = fakeServer();
    const [ani, budi, eve] = [await person(server), await person(server), await person(server)];
    const chat = server.open(ani, budi, eve);
    const { group, id, inbound } = eve.crypto("newGroup", {});
    const { key } = eve.crypto("exportGroup", { inbound });
    const { device } = await eve.keyring.openDevice();
    const [claimed] = await eve.api.claimPrekeys(chat, [budi.deviceId]);
    const target = server.state.devices.get(budi.deviceId) as Registered;
    const { session } = eve.crypto("startSession", {
      device,
      identityKey: target.identityKey,
      signingKey: target.signingKey,
      prekey: claimed?.prekey as Prekey,
    });
    const parcel = { type: "key", senderId: ani.userId, key, from: eve.userId, to: budi.userId };
    const { message } = eve.crypto("encrypt", { session, text: JSON.stringify(parcel) });
    await eve.api.sendEnvelopes(chat, [{ ...message, deviceId: budi.deviceId }]);

    const forged = draftOf(ani, chat, "palsu");
    const content = JSON.parse(forged.payload);
    const { conversationId, kind, targetId, senderId } = forged;
    const text = JSON.stringify({
      id: forged.id,
      conversationId,
      senderId,
      kind,
      targetId,
      content,
    });
    const { body } = eve.crypto("encryptGroup", { group, text });
    const wire = { ...forged, seq: 1, enc: 1, payload: JSON.stringify({ group: id, body }) };
    expect(await read(budi, wire)).toEqual([null]);
  });
});

describe("kunci hilang di jalan", () => {
  test("diminta sekali, dijawab pemiliknya, lalu terbuka", async () => {
    const { server, ani, budi, chat } = await couple();
    server.state.delivers = () => false;
    const one = await send(server, ani, chat, "satu");
    server.state.delivers = () => true;

    expect(await read(budi, one)).toEqual([null]);
    expect(sentBy(server, budi)).toBe(1);
    budi.cipher.searchAgain();
    expect(await read(budi, one)).toEqual([null]);
    expect(sentBy(server, budi)).toBe(1);

    await ani.cipher.receiveKeys();
    await budi.cipher.receiveKeys();
    expect(await read(budi, one)).toEqual(["satu"]);
  });

  test("permintaan dari yang tidak pernah dibagikan kuncinya tidak dijawab", async () => {
    const { server, ani, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    const cici = await person(server);
    server.members(chat).add(cici.userId);

    expect(await read(cici, one)).toEqual([null]);
    expect(sentBy(server, cici)).toBeGreaterThan(0);
    const before = sentBy(server, ani);
    await ani.cipher.receiveKeys();
    expect(sentBy(server, ani)).toBe(before);
  });

  test("permintaan setelah kunci akunnya diganti tidak dijawab", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    await budi.keyring.reset();
    server.state.inbox.clear();

    expect(await read(budi, one)).toEqual([null]);
    const before = sentBy(server, ani);
    await ani.cipher.receiveKeys();
    expect(sentBy(server, ani)).toBe(before);
  });
});

describe("cadangan", () => {
  /** Riwayat dari dua orang, sudah dicadangkan `ani`, dan perangkat barunya. */
  async function history() {
    const all = await couple();
    const { server, ani, budi, chat } = all;
    const one = await send(server, ani, chat, "dari ani");
    const two = await send(server, budi, chat, "dari budi");
    expect(await read(ani, two)).toEqual(["dari budi"]);
    return { ...all, messages: [one, two] };
  }

  test("perangkat baru dengan kunci akun yang sama membuka riwayat lama", async () => {
    const { server, ani, messages } = await history();
    await ani.cipher.saveBackups();
    const next = await another(server, ani);
    expect(await read(next, ...messages)).toEqual(["dari ani", "dari budi"]);
    // Tidak perlu meminta ke siapa pun.
    expect(sentBy(server, next)).toBe(0);
  });

  test("cadangan yang diubah server ditolak", async () => {
    const { server, ani, messages } = await history();
    await ani.cipher.saveBackups();
    const saved = [...(server.state.backups.get(ani.userId)?.values() ?? [])] as [
      KeyBackup,
      KeyBackup,
    ];
    // Isi keduanya ditukar.
    [saved[0].body, saved[1].body] = [saved[1].body, saved[0].body];
    const next = await another(server, ani);
    expect(await read(next, ...messages)).toEqual([null, null]);
  });

  test("gagal menyimpan lalu diulang, yang sudah tersimpan tidak dikirim lagi", async () => {
    const { server, ani } = await history();
    const save = vi.spyOn(ani.api, "saveBackups");
    save.mockRejectedValueOnce(new ApiFailure("offline", "putus"));
    await expect(ani.cipher.saveBackups()).rejects.toThrow("putus");
    expect(server.state.backups.get(ani.userId)).toBeUndefined();
    await ani.cipher.saveBackups();
    expect(server.state.backups.get(ani.userId)?.size).toBe(2);
    await ani.cipher.saveBackups();
    expect(save).toHaveBeenCalledTimes(2);
  });

  test("yang firstIndex-nya lebih kecil menggantikan, di server dan di perangkat", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    expect(await read(budi, one)).toEqual(["satu"]);
    const late = await another(server, budi);
    // Supaya tidak ada nomor yang terpakai oleh kiriman yang ditolak.
    ani.cipher.forgetRoster(chat);
    const two = await send(server, ani, chat, "dua");
    expect(await read(late, two)).toEqual(["dua"]);
    const saved = () => [...(server.state.backups.get(budi.userId)?.values() ?? [])];

    await late.cipher.saveBackups();
    expect(saved().map((each) => each.firstIndex)).toEqual([1]);
    await budi.cipher.saveBackups();
    expect(saved().map((each) => each.firstIndex)).toEqual([0]);
    expect(await read(late, one)).toEqual(["satu"]);
  });
});

describe("gangguan", () => {
  test("kotak masuk yang sama datang dua kali tidak merusak apa pun", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    vi.spyOn(budi.api, "clearInbox").mockRejectedValueOnce(new ApiFailure("offline", "putus"));
    await expect(budi.cipher.receiveKeys()).rejects.toThrow("putus");
    expect(server.state.inbox.get(budi.deviceId)).toHaveLength(1);
    await budi.cipher.receiveKeys();
    expect(server.state.inbox.get(budi.deviceId)).toEqual([]);
    expect(await read(budi, one)).toEqual(["satu"]);
    const two = await send(server, budi, chat, "dua");
    expect(await read(ani, two)).toEqual(["dua"]);
  });

  test("dua perangkat memulai sesi bersamaan", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "dari ani");
    const two = await send(server, budi, chat, "dari budi");
    expect(await read(budi, one)).toEqual(["dari ani"]);
    expect(await read(ani, two)).toEqual(["dari budi"]);
    // Kunci baru, supaya sesinya dipakai lagi.
    for (let week = 1; week <= 3; week++) {
      vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000);
      for (const [from, to] of [
        [ani, budi],
        [budi, ani],
      ] as const) {
        const message = await send(server, from, chat, `minggu ${week}`);
        expect(await read(to, message)).toEqual([`minggu ${week}`]);
      }
    }
  });

  test("sesi rusak pulih sendiri", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    expect(await read(budi, one)).toEqual(["satu"]);
    const two = await send(server, budi, chat, "dua");
    expect(await read(ani, two)).toEqual(["dua"]);
    budi.memory.saved.set(
      `${budi.identityKey()}:session:${ani.identityKey()}`,
      JSON.stringify(["rusak"]),
    );

    vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000);
    const three = await send(server, ani, chat, "tiga");
    expect(await read(budi, three)).toEqual([null]);
    await ani.cipher.receiveKeys();
    await budi.cipher.receiveKeys();
    expect(await read(budi, three)).toEqual(["tiga"]);
    const four = await send(server, budi, chat, "empat");
    expect(await read(ani, four)).toEqual(["empat"]);
  });

  test("kunci perangkat hilang lalu dibuat baru: tetap bisa mengirim dan menerima", async () => {
    const { server, ani, budi, chat } = await couple();
    const code = await budi.keyring.recoveryCode();
    const one = await send(server, ani, chat, "satu");
    expect(await read(budi, one)).toEqual(["satu"]);
    const two = await send(server, budi, chat, "dua");
    expect(await read(ani, two)).toEqual(["dua"]);
    const oldIdentity = budi.identityKey();

    const again = makeDevice(server, budi.userId, budi);
    await again.keyring.restore(code);
    expect(again.identityKey()).not.toBe(oldIdentity);

    const three = await send(server, again, chat, "tiga");
    expect(await read(ani, three)).toEqual(["tiga"]);
    expect(await read(again, three)).toEqual(["tiga"]);
    const four = await send(server, ani, chat, "empat");
    expect(await read(again, four)).toEqual(["empat"]);
  });

  test.each(["sebelum", "sesudah"])(
    "sendEnvelopes gagal %s kirimannya sampai, lalu diulang",
    async (when) => {
      const server = fakeServer();
      const [ani, budi, cici] = [await person(server), await person(server), await person(server)];
      const chat = server.open(ani, budi);
      const original = ani.api.sendEnvelopes;
      const break_ = () =>
        vi.spyOn(ani.api, "sendEnvelopes").mockImplementationOnce(async (id, envelopes) => {
          if (when === "sesudah") await original(id, envelopes);
          throw new ApiFailure("offline", "putus");
        });

      // Saat kunci pertama dibagikan.
      break_();
      await expect(send(server, ani, chat, "satu")).rejects.toThrow("putus");
      const one = await send(server, ani, chat, "satu");
      expect(await read(budi, one)).toEqual(["satu"]);

      // Saat kunci yang sudah dipakai dibagikan ke anggota baru.
      server.members(chat).add(cici.userId);
      ani.cipher.forgetRoster(chat);
      break_();
      await expect(send(server, ani, chat, "dua")).rejects.toThrow("putus");
      const two = await send(server, ani, chat, "dua");
      expect(await read(budi, two)).toEqual(["dua"]);
      expect(await read(cici, two)).toEqual(["dua"]);
    },
  );
});

describe("kode keamanan", () => {
  const codeOf = (device: Device, chat: string, other: Device) =>
    device.cipher.securityCode(chat, other.userId);
  const changedFor = (device: Device, other: Device) =>
    listChangedPeople(device.memory.store, [other.userId]);

  test("sama di kedua sisi, 60 angka, dan tidak berubah saat menambah perangkat", async () => {
    const { server, ani, budi, chat } = await couple();
    const code = await codeOf(ani, chat, budi);
    expect(code).toMatch(/^\d{60}$/);
    expect(await codeOf(budi, chat, ani)).toBe(code);
    const budiLain = await another(server, budi);
    expect(await codeOf(ani, chat, budi)).toBe(code);
    expect(await codeOf(budiLain, chat, ani)).toBe(code);
    expect(await changedFor(ani, budi)).toEqual([]);
  });

  test("orang tanpa kunci: undefined", async () => {
    const server = fakeServer();
    const ani = await person(server);
    const cici = makeDevice(server, crypto.randomUUID());
    const chat = server.open(ani, cici);
    expect(await codeOf(ani, chat, cici)).toBeUndefined();
  });

  test("tanpa jaringan memakai kunci terakhir", async () => {
    const { ani, budi, chat } = await couple();
    const code = await codeOf(ani, chat, budi);
    vi.spyOn(ani.api, "getRoster").mockRejectedValue(new ApiFailure("offline", "putus"));
    expect(await codeOf(ani, chat, budi)).toBe(code);
  });

  test("setelah reset akun: berubah dan ditandai sampai dilihat, lalu bisa lagi", async () => {
    const { ani, budi, chat } = await couple();
    const first = await codeOf(ani, chat, budi);
    await budi.keyring.reset();
    const second = await codeOf(ani, chat, budi);
    expect(second).not.toBe(first);
    expect(await codeOf(budi, chat, ani)).toBe(second);
    expect(await changedFor(ani, budi)).toEqual([budi.userId]);

    await acceptChangedPeople(ani.memory.store, [budi.userId, "tidak-dikenal"]);
    expect(await changedFor(ani, budi)).toEqual([]);
    // Dilihat lagi tanpa perubahan.
    await codeOf(ani, chat, budi);
    expect(await changedFor(ani, budi)).toEqual([]);

    await budi.keyring.reset();
    expect(await codeOf(ani, chat, budi)).not.toBe(second);
    expect(await changedFor(ani, budi)).toEqual([budi.userId]);
  });

  test("server menukar kunci akun: kodenya berbeda di kedua sisi", async () => {
    const { server, ani, budi, chat } = await couple();
    const eve = await person(server);
    const fake = server.state.accounts.get(eve.userId) as string;
    for (const [viewer, victim] of [
      [ani, budi],
      [budi, ani],
    ] as const) {
      const getRoster = viewer.api.getRoster;
      vi.spyOn(viewer.api, "getRoster").mockImplementation(async (id) => {
        const roster = await getRoster(id);
        const people = roster.people.map((each) =>
          each.userId === victim.userId ? { ...each, accountKey: fake } : each,
        );
        return { ...roster, people };
      });
    }
    const seenByAni = await codeOf(ani, chat, budi);
    const seenByBudi = await codeOf(budi, chat, ani);
    expect(seenByAni).toMatch(/^\d{60}$/);
    expect(seenByBudi).not.toBe(seenByAni);
  });
});

describe("kunci akun lama", () => {
  async function isOld(device: Device, message: Message) {
    const [opened] = await device.cipher.open([message]);
    await settled(device);
    expect(opened?.enc).toBe(0);
    return hasOldKey(opened as Message);
  }
  /** `ani` mengganti kunci akunnya, dan `viewer` sudah melihat yang baru. */
  async function resetAni(viewer: Device, chat: string, ani: Device) {
    await ani.keyring.reset();
    await viewer.cipher.securityCode(chat, ani.userId);
  }

  test("pesan lama ditandai, pesan baru tidak", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "lama");
    expect(await isOld(budi, one)).toBe(false);
    await resetAni(budi, chat, ani);
    expect(await isOld(budi, one)).toBe(true);
    ani.cipher.forgetRoster(chat);
    const two = await send(server, ani, chat, "baru");
    expect(await isOld(budi, two)).toBe(false);
  });

  test("juga setelah kuncinya dipulihkan dari cadangan", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "lama");
    expect(await isOld(budi, one)).toBe(false);
    await budi.cipher.saveBackups();
    const other = await another(server, budi);
    await resetAni(other, chat, ani);
    expect(await isOld(other, one)).toBe(true);
    expect(sentBy(server, other)).toBe(0);
  });

  test("perintah hapus dengan kunci lama tetap terkunci", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    const gone = await send(server, ani, chat, "", { kind: "delete", targetId: one.id });
    const encOf = async () => {
      const [opened] = await budi.cipher.open([gone]);
      await settled(budi);
      return opened?.enc;
    };
    expect(await encOf()).toBe(0);
    await resetAni(budi, chat, ani);
    expect(await encOf()).toBe(1);
  });

  test.each([false, true])(
    "diteruskan perangkat sendiri, pengirim ganti kunci %s",
    async (isReset) => {
      const { server, ani, budi, chat } = await couple();
      const other = await another(server, budi);
      // Kiriman dari ani ke perangkat kedua hilang, jadi hanya perangkat sendiri yang membantu.
      server.state.delivers = (from, to) => !(from === ani.deviceId && to === other.deviceId);
      const one = await send(server, ani, chat, "lama");
      expect(await isOld(budi, one)).toBe(false);
      if (isReset) await resetAni(budi, chat, ani);
      expect(await read(other, one)).toEqual([null]);
      await budi.cipher.receiveKeys();
      await other.cipher.receiveKeys();
      expect(await isOld(other, one)).toBe(isReset);
    },
  );
});

describe("kiriman Olm rusak", () => {
  test("sesi lama tetap dipakai, dan kiriman berikutnya memulai sesi baru", async () => {
    const { server, ani, budi, chat } = await couple();
    const one = await send(server, ani, chat, "satu");
    expect(await read(budi, one)).toEqual(["satu"]);
    const reply = await send(server, budi, chat, "balasan");
    expect(await read(ani, reply)).toEqual(["balasan"]);

    // Kunci untuk percakapan kedua tertahan di kotak masuk, didahului kiriman rusak.
    const second = server.open(ani, budi);
    const two = await send(server, ani, second, "dua");
    const [held] = server.state.inbox.get(budi.deviceId) as [InboxItem];
    expect(held.type).toBe(1);
    const broken = { ...held, id: crypto.randomUUID(), body: "A".repeat(held.body.length) };
    server.state.inbox.set(budi.deviceId, [broken, held]);
    await budi.cipher.receiveKeys();
    expect(await read(budi, two)).toEqual(["dua"]);

    const before = server.state.envelopes.length;
    const third = server.open(ani, budi);
    const three = await send(server, budi, third, "tiga");
    expect(server.state.envelopes.slice(before).map((each) => each.type)).toEqual([0]);
    expect(await read(ani, three)).toEqual(["tiga"]);
  });
});
