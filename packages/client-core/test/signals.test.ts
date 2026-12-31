import type { Conversation, Member } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import { createSignals } from "../src/signals.ts";
import { packText } from "../src/text.ts";
import { another, couple, type Device, draftOf, send, settled } from "./devices.ts";

const member = (userId: string): Member => ({
  id: userId,
  phone: "+62812",
  name: null,
  about: null,
  avatarKey: null,
  deliveredSeq: 0,
  readSeq: 0,
  role: "member",
});

function signalsOf(device: Device, ...members: Device[]) {
  return signalsIn("direct", device, ...members);
}

function signalsIn(type: "direct" | "group", device: Device, ...members: Device[]) {
  const getConversation = async (id: string): Promise<Conversation & { hasOlder: boolean }> => ({
    id,
    type,
    title: null,
    avatarKey: null,
    lastSeq: 0,
    joinedSeq: 0,
    members: members.map((each) => member(each.userId)),
    isBlocked: false,
    hasOlder: false,
  });
  return createSignals({
    userId: device.userId,
    store: { getConversation },
    cipher: device.cipher,
  });
}

const offer = { type: "offer", round: 1, sdp: "v=0 a=fingerprint:rahasia candidate" };

async function setup() {
  const all = await couple();
  const { ani, budi, chat } = all;
  const fromAni = signalsOf(ani, ani, budi);
  const toBudi = signalsOf(budi, ani, budi);
  const call = { id: crypto.randomUUID(), conversationId: chat };
  const open = async (data: string, place = call) => {
    const opened = await toBudi.open(place, data);
    await settled(budi);
    return opened;
  };
  return { ...all, fromAni, toBudi, call, open };
}

describe("sinyal panggilan", () => {
  test("bolak-balik, dan isinya tidak terbaca di jalan", async () => {
    const { server, ani, fromAni, toBudi, call, open } = await setup();
    const one = await fromAni.seal(call, 1, offer);
    expect(await open(one)).toEqual({ number: 1, content: offer });
    const two = await toBudi.seal(call, 1, { type: "answer", sdp: "jawaban: rahasia" });
    expect(await fromAni.open(call, two)).toEqual({
      number: 1,
      content: { type: "answer", sdp: "jawaban: rahasia" },
    });
    await settled(ani);

    const all = [one, two, ...server.state.log].join("\n");
    // Penandanya memuat huruf di luar base64, supaya tidak muncul kebetulan di sandi.
    for (const secret of ["v=0", "a=fingerprint:", "rahasia candidate", "jawaban: rahasia"]) {
      expect(all).not.toContain(secret);
    }
  });

  test.each<[string, (data: string) => string]>([
    ["tidak terkunci", () => JSON.stringify(offer)],
    [
      "isi tidak terkunci di dalam bentuknya",
      () => JSON.stringify({ number: 1, payload: JSON.stringify(offer) }),
    ],
    ["bukan JSON", () => "rusak"],
    [
      "isinya diubah",
      (data) => {
        const { number, payload } = JSON.parse(data);
        const { group, body } = JSON.parse(payload);
        const at = Math.floor(body.length / 2);
        const changed = body.slice(0, at) + (body[at] === "A" ? "B" : "A") + body.slice(at + 1);
        return JSON.stringify({ number, payload: JSON.stringify({ group, body: changed }) });
      },
    ],
    ["nomor di luar diganti", (data) => JSON.stringify({ ...JSON.parse(data), number: 2 })],
  ])("%s: ditolak", async (_name, change) => {
    const { fromAni, call, open } = await setup();
    const data = await fromAni.seal(call, 1, offer);
    expect(await open(change(data))).toBeUndefined();
    expect(await open(data)).toBeDefined();
  });

  test("dipindah ke panggilan atau percakapan lain, atau dipantulkan: ditolak", async () => {
    const { server, ani, budi, fromAni, call, open } = await setup();
    const data = await fromAni.seal(call, 1, offer);
    expect(await open(data, { ...call, id: crypto.randomUUID() })).toBeUndefined();
    const other = server.open(ani, budi);
    expect(await open(data, { ...call, conversationId: other })).toBeUndefined();
    expect(await fromAni.open(call, data)).toBeUndefined();
    await settled(ani);
    expect(await open(data)).toBeDefined();
  });

  test("pesan chat tidak berlaku sebagai sinyal", async () => {
    const { ani, budi, chat, call, open } = await setup();
    // Sama persis dengan bentuk sinyal nomor 1, kecuali jenisnya.
    const draft = draftOf(ani, chat, "", { targetId: call.id });
    const message = { ...draft, id: "1", payload: packText("halo") };
    const { payload } = await ani.cipher.seal(message, [ani.userId, budi.userId]);
    expect(await open(JSON.stringify({ number: 1, payload }))).toBeUndefined();
    const [asMessage] = await budi.cipher.open([{ ...message, enc: 1, payload }]);
    expect(asMessage?.enc).toBe(0);
  });

  test("sinyal tidak bisa ditampilkan sebagai pesan", async () => {
    const { server, ani, budi, chat, fromAni, call } = await setup();
    // Kuncinya sudah dipunyai budi, jadi penolakannya bukan karena kunci kurang.
    const one = await send(server, ani, chat, "satu");
    await budi.cipher.open([one]);
    const { payload } = JSON.parse(await fromAni.seal(call, 1, offer));
    const wire = { ...one, id: "1", targetId: call.id, payload };
    for (const kind of ["text", "system", "call"] as const) {
      const [opened] = await budi.cipher.open([{ ...wire, kind }]);
      expect(opened?.enc).toBe(1);
    }
    await settled(budi);
  });

  test("perangkat lawan yang baru masuk bisa membuka sinyal pertama", async () => {
    const { server, ani, budi, chat, fromAni, call } = await setup();
    await send(server, ani, chat, "daftar perangkat sudah diambil");
    const budiLain = await another(server, budi);
    const data = await fromAni.seal(call, 1, offer);
    const opened = await signalsOf(budiLain, ani, budi).open(call, data);
    await settled(budiLain);
    expect(opened?.content).toEqual(offer);
  });

  test("grup: tidak bisa dikunci maupun dibuka", async () => {
    const { ani, budi, fromAni, call } = await setup();
    const data = await fromAni.seal(call, 1, offer);
    await expect(signalsIn("group", ani, ani, budi).seal(call, 1, offer)).rejects.toThrow(
      "chat berdua",
    );
    expect(await signalsIn("group", budi, ani, budi).open(call, data)).toBeUndefined();
    await settled(budi);
  });

  test("dikunci dengan kunci akun yang sudah diganti: ditolak", async () => {
    const { ani, budi, chat, fromAni, call, open } = await setup();
    const data = await fromAni.seal(call, 1, offer);
    expect(await open(data)).toBeDefined();
    await ani.keyring.reset();
    await budi.cipher.securityCode(chat, ani.userId);
    expect(await open(data)).toBeUndefined();
  });
});
