import { type CallKind, type CallOutcome, type CallReply, RING_SECONDS } from "@chatara/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ShownError } from "../src/api.ts";
import { type Call, type CallMedia, createCalls, describeCall } from "../src/calls.ts";
import type { Signals } from "../src/signals.ts";
import { uid } from "./uid.ts";

const [MASUK, MASUK_2, C1, C2] = [uid("masuk-1"), uid("masuk-2"), uid("c1"), uid("c2")];

class Track {
  enabled = true;
  readyState: "live" | "ended" = "live";
  readonly kind: "audio" | "video";
  constructor(kind: "audio" | "video") {
    this.kind = kind;
  }
  stop() {
    this.readyState = "ended";
  }
}

class Transceiver {
  direction = "recvonly";
  readonly receiver: { track: Track };
  readonly sender: { track: Track | null; replaceTrack(track: Track | null): Promise<void> };
  constructor(kind: "audio" | "video", own: Track | null) {
    this.receiver = { track: new Track(kind) };
    this.sender = {
      track: own,
      replaceTrack: async (track) => {
        this.sender.track = track;
      },
    };
  }
}

class Peer {
  connectionState = "new";
  signalingState = "stable";
  remoteDescription: { type: string; sdp: string } | null = null;
  isClosed = false;
  offers: ({ iceRestart?: boolean } | undefined)[] = [];
  candidates: unknown[] = [];
  transceivers: Transceiver[] = [];
  readonly config: RTCConfiguration;
  private listeners = new Map<string, (event: unknown) => void>();
  constructor(config: RTCConfiguration) {
    this.config = config;
  }
  addEventListener(name: string, listener: (event: unknown) => void) {
    this.listeners.set(name, listener);
  }
  fire(name: string, event: unknown = {}) {
    this.listeners.get(name)?.(event);
  }
  become(state: string) {
    this.connectionState = state;
    this.fire("connectionstatechange");
  }
  addTransceiver(source: Track | "audio" | "video") {
    const kind = typeof source === "string" ? source : source.kind;
    this.transceivers.push(new Transceiver(kind, typeof source === "string" ? null : source));
  }
  getTransceivers() {
    return this.transceivers;
  }
  async createOffer(options?: { iceRestart?: boolean }) {
    this.offers.push(options);
    return { type: "offer", sdp: `tawaran-${this.offers.length}` };
  }
  async createAnswer() {
    return { type: "answer", sdp: "jawaban" };
  }
  async setLocalDescription({ type }: { type: string }) {
    this.signalingState = type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(description: { type: string; sdp: string }) {
    this.remoteDescription = description;
    if (description.type === "answer") this.signalingState = "stable";
    // Penerima baru punya transceiver setelah tawarannya dipasang.
    else if (this.transceivers.length === 0) {
      this.transceivers = [new Transceiver("audio", null), new Transceiver("video", null)];
    }
  }
  async addIceCandidate(candidate: unknown) {
    this.candidates.push(candidate);
  }
  close() {
    this.isClosed = true;
  }
}

const ice = [{ urls: ["turn:contoh"], username: "u", credential: "c" }];
const accepted: CallReply = { ok: true, iceServers: ice };
const refused = (message: string): CallReply => ({ ok: false, code: "conflict", message }) as never;

/** Soket palsu. `reply` menentukan jawaban server untuk `emitWithAck`. */
class FakeSocket {
  connected = true;
  sent: unknown[][] = [];
  asked: unknown[][] = [];
  reply: (event: string) => Promise<CallReply> = async () => accepted;
  private handlers = new Map<string, (...args: unknown[]) => void>();
  on(event: string, handler: (...args: unknown[]) => void) {
    this.handlers.set(event, handler);
  }
  receive(event: string, ...args: unknown[]) {
    this.handlers.get(event)?.(...args);
  }
  emit(event: string, ...args: unknown[]) {
    this.sent.push([event, ...args]);
  }
  timeout() {
    return this;
  }
  emitWithAck(event: string, ...args: unknown[]) {
    this.asked.push([event, ...args]);
    return this.reply(event);
  }
}

/** Penguncian tiruan: isinya hanya dibungkus bersama nomornya. */
function fakeSignals() {
  const state = {
    /** Ditunggu sebelum sinyal nomor itu selesai dikunci atau dibuka. */
    sealing: async (_number: number) => {},
    opening: async () => {},
    /** Nomor terakhir yang "dikirim" lawan. */
    received: 0,
  };
  const api: Signals = {
    async seal(_call, number, content) {
      await state.sealing(number);
      return JSON.stringify({ number, content });
    },
    async open(_call, data) {
      await state.opening();
      try {
        return JSON.parse(data) as { number: number; content: unknown };
      } catch {
        return undefined;
      }
    },
  };
  return { state, api };
}

let sealer: ReturnType<typeof fakeSignals>;
let socket: FakeSocket;
let peers: Peer[];
let tracks: Track[];
let media: {
  open: (kind: CallKind) => Promise<MediaStreamTrack[]>;
  openCamera: (current?: MediaStreamTrack) => Promise<MediaStreamTrack>;
};
let calls: ReturnType<typeof createCalls>;

const newTrack = (kind: "audio" | "video") => {
  const track = new Track(kind);
  tracks.push(track);
  return track;
};
const asTrack = (track: Track) => track as unknown as MediaStreamTrack;
const openTracks = async (kind: CallKind) =>
  (kind === "video" ? [newTrack("audio"), newTrack("video")] : [newTrack("audio")]).map(asTrack);

const create = (withMedia = true, isVisible = () => true) => {
  const platform = {
    open: (kind: CallKind) => media.open(kind),
    openCamera: (current?: MediaStreamTrack) => media.openCamera(current),
    connect: (config: RTCConfiguration) => {
      const peer = new Peer(config);
      peers.push(peer);
      return peer as unknown as RTCPeerConnection;
    },
  } satisfies CallMedia;
  return createCalls(socket as never, {
    media: withMedia ? platform : undefined,
    isVisible,
    signals: sealer.api,
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  socket = new FakeSocket();
  sealer = fakeSignals();
  peers = [];
  tracks = [];
  media = { open: openTracks, openCamera: async () => asTrack(newTrack("video")) };
  calls = create();
});
afterEach(() => vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(0);
const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
const now = () => calls.current() as Call;
const phase = () => calls.current()?.phase;
const peer = () => peers.at(-1) as Peer;
const allStopped = () => tracks.every((track) => track.readyState === "ended");
const emitted = (event: string) => socket.sent.filter(([name]) => name === event);
const signals = () =>
  emitted("call:signal").map((each) => JSON.parse((each[1] as { data: string }).data).content);
const ofType = (type: string) => signals().filter((each) => each.type === type);
/** `data` berupa teks dikirim apa adanya, yaitu yang tidak bisa dibuka. */
const signal = async (data: unknown, callId = now().id, number?: number) => {
  const sealed = () => JSON.stringify({ number: number ?? ++sealer.state.received, content: data });
  socket.receive("call:signal", { callId, data: typeof data === "string" ? data : sealed() });
  await settle();
};
const ended = async (outcome: CallOutcome, callId = now().id) => {
  socket.receive("call:ended", { callId, outcome });
  await settle();
};
const candidate = (name: string) => ({ type: "candidate", candidate: { candidate: name } });
const incoming = (id = MASUK, kind: CallKind = "voice", conversationId = C1) => ({
  id,
  conversationId,
  kind,
  callerId: uid("budi"),
});
const ring = async (...args: Parameters<typeof incoming>) => {
  const reply = vi.fn();
  socket.receive("call:incoming", incoming(...args), reply);
  await settle();
  return reply;
};

/** Menelepon sampai diangkat: tawaran pertama sudah terkirim. */
const dial = async (kind: CallKind = "voice") => {
  await calls.start(C1, kind);
  socket.receive("call:answered", now().id);
  await settle();
};
const dialled = async (kind: CallKind = "voice") => {
  await dial(kind);
  peer().become("connected");
};
const pickUp = async (kind: CallKind = "voice") => {
  await ring(MASUK, kind);
  await calls.answer();
  await settle();
};
/** Menahan izin sampai `grant` atau `deny` dipanggil. */
const holdPermission = () => {
  const held = {} as { grant: () => Promise<void>; deny: () => Promise<void> };
  media.open = (kind) =>
    new Promise((resolve, reject) => {
      held.grant = async () => {
        resolve(await openTracks(kind));
        await settle();
      };
      held.deny = async () => {
        reject(new ShownError("Izin mikrofon ditolak."));
        await settle();
      };
    });
  return held;
};

describe("menelepon", () => {
  test("ringing → connecting → ongoing, connectedAt tetap setelah reconnecting", async () => {
    await calls.start(C1, "voice");
    expect(phase()).toBe("ringing");
    expect(socket.asked).toEqual([
      ["call:start", { id: now().id, conversationId: C1, kind: "voice" }],
    ]);
    socket.receive("call:answered", now().id);
    await settle();
    expect(phase()).toBe("connecting");
    expect(peer().config.iceServers).toEqual(ice);
    expect(ofType("offer")).toEqual([{ type: "offer", round: 1, sdp: "tawaran-1" }]);
    expect(peer().transceivers.map((each) => each.receiver.track.kind)).toEqual(["audio", "video"]);

    peer().become("connected");
    expect(phase()).toBe("ongoing");
    const { connectedAt } = now();
    expect(connectedAt).toBe(Date.now());

    await wait(5);
    peer().become("disconnected");
    expect(phase()).toBe("reconnecting");
    await wait(1);
    peer().become("connected");
    expect(phase()).toBe("ongoing");
    expect(now().connectedAt).toBe(connectedAt);
    // Sudah pulih, jadi tidak ada yang diulang atau diakhiri.
    await wait(60);
    expect(peer().offers).toHaveLength(1);
    expect(phase()).toBe("ongoing");
  });

  test("selama sudah menelepon, start diabaikan", async () => {
    await calls.start(C1, "voice");
    await calls.start(C2, "video");
    expect(socket.asked).toHaveLength(1);
    expect(now().conversationId).toBe(C1);
  });

  test("tidak ada jaringan: tidak dikirim, mikrofon dimatikan", async () => {
    socket.connected = false;
    await calls.start(C1, "voice");
    expect(now().ending).toBe("Tidak ada jaringan. Coba lagi sebentar.");
    expect(socket.asked).toEqual([]);
    expect(allStopped()).toBe(true);
  });

  test("tidak dijawab server: keterangan umum, diakhiri", async () => {
    socket.reply = () => Promise.reject(new Error("timeout"));
    await calls.start(C1, "video");
    expect(now().ending).toBe("Panggilannya gagal. Cek internet kamu.");
    expect(emitted("call:end")).toHaveLength(1);
    expect(allStopped()).toBe(true);
  });

  test("dibatalkan selama menunggu server: diakhiri lagi setelah dijawab", async () => {
    let answer = (_: CallReply) => {};
    socket.reply = () => new Promise((resolve) => (answer = resolve));
    const started = calls.start(C1, "video");
    await settle();
    const { id } = now();
    calls.hangUp();
    expect(allStopped()).toBe(true);
    answer(accepted);
    await started;
    expect(emitted("call:end")).toEqual([
      ["call:end", id],
      ["call:end", id],
    ]);
  });

  test("tidak tersambung dalam 30 detik setelah diangkat", async () => {
    await dial();
    await wait(30);
    expect(now().ending).toBe("Tidak bisa tersambung. Coba lagi");
    expect(emitted("call:end")).toHaveLength(1);
    expect(peer().isClosed).toBe(true);
    expect(allStopped()).toBe(true);
  });

  test("sinyal datang sebelum kabar diangkat: langsung menyambung", async () => {
    await calls.start(C1, "voice");
    await signal({ type: "camera", isOn: false });
    expect(phase()).toBe("connecting");
    expect(peers).toHaveLength(1);
    socket.receive("call:answered", now().id);
    await settle();
    expect(peers).toHaveLength(1);
  });
});

describe("ditelepon", () => {
  test("dibalas visible, dan incoming → answer → menjawab tawaran dengan round yang sama", async () => {
    calls = create(true, () => false);
    const reply = await ring(MASUK, "video");
    expect(reply).toHaveBeenCalledWith({ visible: false });
    expect(phase()).toBe("incoming");
    expect(tracks).toEqual([]);

    await calls.answer();
    expect(socket.asked).toEqual([["call:answer", MASUK]]);
    expect(phase()).toBe("connecting");
    // Tawaran hanya dibuat penelepon.
    expect(peer().offers).toEqual([]);

    await signal({ type: "offer", round: 7, sdp: "tawaran" });
    expect(ofType("answer")).toEqual([{ type: "answer", round: 7, sdp: "jawaban" }]);
    expect(peer().transceivers.map((each) => each.sender.track)).toEqual(tracks);
    expect(peer().transceivers.map((each) => each.direction)).toEqual(["sendrecv", "sendrecv"]);
    expect(ofType("camera")).toEqual([{ type: "camera", isOn: true }]);
  });

  test("kandidat ICE sebelum tawaran disimpan lalu dipakai", async () => {
    await pickUp();
    await signal(candidate("a"));
    await signal(candidate("b"));
    expect(peer().candidates).toEqual([]);
    await signal({ type: "offer", round: 1, sdp: "tawaran" });
    expect(peer().candidates).toEqual([{ candidate: "a" }, { candidate: "b" }]);
    await signal(candidate("c"));
    expect(peer().candidates).toHaveLength(3);
  });

  test("diakhiri di tempat lain atau sebelum diangkat: langsung hilang", async () => {
    for (const outcome of ["answered", "missed", "declined", "busy"] as const) {
      await ring(uid(`masuk-${outcome}`));
      await ended(outcome);
      expect(calls.current()).toBeUndefined();
    }
    expect(emitted("call:end")).toEqual([]);
  });

  test("berdering hilang sendiri kalau kabar berakhirnya tidak datang", async () => {
    await ring();
    await wait(RING_SECONDS + 4);
    expect(phase()).toBe("incoming");
    await wait(1);
    expect(calls.current()).toBeUndefined();
  });

  const drop = () => {
    socket.connected = false;
    socket.receive("disconnect");
  };
  const restore = () => {
    socket.connected = true;
    socket.receive("connect");
  };
  /** Jawaban server ditahan sampai dipanggil. */
  const holdReply = () => {
    const held = { answer: (_: CallReply) => {} };
    socket.reply = () => new Promise((resolve) => (held.answer = resolve));
    return held;
  };

  test("soket terputus: tetap berdering; tersambung lagi tanpa kabar ulang, hilang 5 detik", async () => {
    await ring();
    drop();
    await wait(20);
    expect(phase()).toBe("incoming");
    restore();
    await wait(4.9);
    expect(phase()).toBe("incoming");
    await wait(0.1);
    expect(calls.current()).toBeUndefined();
    expect(socket.sent).toEqual([]);
    expect(socket.asked).toEqual([]);
  });

  test("dikabarkan lagi setelah tersambung: batas deringnya mulai lagi", async () => {
    await ring();
    drop();
    restore();
    await wait(3);
    await ring();
    await wait(RING_SECONDS + 4);
    expect(phase()).toBe("incoming");
    await wait(1);
    expect(calls.current()).toBeUndefined();
  });

  test("dikabarkan lagi selama izin ditanyakan: tidak ikut hilang", async () => {
    const permission = holdPermission();
    await ring();
    drop();
    restore();
    const answered = calls.answer();
    await ring();
    await wait(6);
    expect(phase()).toBe("connecting");
    await permission.grant();
    await answered;
    expect(socket.asked).toEqual([["call:answer", MASUK]]);
    expect(phase()).toBe("connecting");
  });

  test("tidak dikabarkan lagi selama izin ditanyakan: hilang, mikrofon dimatikan", async () => {
    const permission = holdPermission();
    await ring();
    drop();
    restore();
    const answered = calls.answer();
    await wait(5);
    expect(calls.current()).toBeUndefined();
    await permission.grant();
    await answered;
    expect(allStopped()).toBe(true);
    expect(socket.asked).toEqual([]);
  });

  test("diangkat saat terputus: call:answer tetap dikirim, jalan setelah dijawab", async () => {
    await ring();
    drop();
    const server = holdReply();
    const answered = calls.answer();
    await settle();
    expect(socket.asked).toEqual([["call:answer", MASUK]]);
    expect(phase()).toBe("connecting");
    restore();
    server.answer(accepted);
    await answered;
    expect(peers).toHaveLength(1);
    expect(phase()).toBe("connecting");
    expect(now().ending).toBeUndefined();
  });

  test("diangkat saat terputus tanpa jawaban 10 detik: keterangan umum, diakhiri", async () => {
    await ring();
    drop();
    const timeout = vi.spyOn(socket, "timeout");
    socket.reply = () =>
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error("timeout")), 10_000));
    const answered = calls.answer();
    await wait(10);
    await answered;
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(now().ending).toBe("Panggilannya gagal. Cek internet kamu.");
    expect(emitted("call:end")).toHaveLength(1);
    expect(allStopped()).toBe(true);
  });

  test("batas dering tidak mengakhiri selama call:answer menunggu jawaban", async () => {
    await ring();
    await wait(RING_SECONDS);
    const server = holdReply();
    const answered = calls.answer();
    await wait(9);
    expect(phase()).toBe("connecting");
    server.answer(accepted);
    await answered;
    expect(peers).toHaveLength(1);
  });

  test("ditolak: mengirim call:end, tanpa membuka mikrofon", async () => {
    await ring();
    calls.hangUp();
    expect(emitted("call:end")).toEqual([["call:end", MASUK]]);
    expect(calls.current()).toBeUndefined();
    expect(tracks).toEqual([]);
  });

  test("mikrofon gagal saat diangkat: tetap berdering, bisa dicoba lagi", async () => {
    media.open = () => Promise.reject(new ShownError("Izin mikrofon ditolak."));
    await pickUp();
    expect(now()).toMatchObject({ phase: "incoming", error: "Izin mikrofon ditolak." });
    expect(socket.sent).toEqual([]);
    expect(socket.asked).toEqual([]);

    await calls.answer();
    expect(phase()).toBe("incoming");

    media.open = openTracks;
    await calls.answer();
    expect(socket.asked).toEqual([["call:answer", MASUK]]);
    expect(now()).toMatchObject({ phase: "connecting" });
    expect(now().error).toBeUndefined();
  });

  test("setelah gagal dibuka, deringnya tetap berhenti sendiri", async () => {
    media.open = () => Promise.reject(new ShownError("Izin mikrofon ditolak."));
    await pickUp();
    await wait(RING_SECONDS + 5);
    expect(calls.current()).toBeUndefined();
    expect(socket.sent).toEqual([]);
  });

  test("server menolak saat diangkat: keterangannya tampil, mikrofon dimatikan", async () => {
    socket.reply = async () => refused("Panggilannya sudah berakhir.");
    await pickUp("video");
    expect(now().ending).toBe("Panggilannya sudah berakhir.");
    expect(peers).toEqual([]);
    expect(allStopped()).toBe(true);
  });
});

describe("mikrofon dan kamera dihentikan di setiap jalan keluar", () => {
  test.each([
    ["ditutup", async () => calls.hangUp()],
    ["ditolak", () => ended("declined")],
    ["diakhiri lawan", () => ended("answered")],
    ["leave", async () => calls.leave()],
    [
      "gagal tersambung",
      async () => {
        peer().become("failed");
        await wait(30);
      },
    ],
  ])("%s", async (_, leave) => {
    await dial("video");
    expect(allStopped()).toBe(false);
    await leave();
    expect(tracks).toHaveLength(2);
    expect(allStopped()).toBe(true);
    expect(peer().isClosed).toBe(true);
  });

  test("dibatalkan saat izin masih ditanyakan (menelepon)", async () => {
    const permission = holdPermission();
    const started = calls.start(C1, "video");
    calls.hangUp();
    await permission.grant();
    await started;
    expect(tracks).toHaveLength(2);
    expect(allStopped()).toBe(true);
    expect(socket.asked).toEqual([]);
  });

  test("berakhir saat izin masih ditanyakan (mengangkat)", async () => {
    const permission = holdPermission();
    await ring(MASUK, "video");
    const answered = calls.answer();
    await ended("missed");
    await permission.grant();
    await answered;
    expect(allStopped()).toBe(true);
    expect(socket.asked).toEqual([]);
  });

  test.each([
    ["menelepon suara", "voice", false],
    ["video call", "video", false],
    ["mengangkat suara", "voice", true],
    ["mengangkat video", "video", true],
  ] as const)(
    "tombol kamera diabaikan selama mikrofon belum terbuka (%s)",
    async (_, kind, isAnswering) => {
      const permission = holdPermission();
      const openCamera = vi.fn(async () => asTrack(newTrack("video")));
      media.openCamera = openCamera;
      if (isAnswering) await ring(MASUK, kind);
      const pending = isAnswering ? calls.answer() : calls.start(C1, kind);
      await calls.toggleCamera();
      await calls.switchCamera();
      expect(openCamera).not.toHaveBeenCalled();
      expect(now().camera).toBeUndefined();

      await permission.grant();
      await pending;
      // Video call sudah membawa kameranya, jadi tombolnya mematikan dulu.
      if (kind === "video") await calls.toggleCamera();
      await calls.toggleCamera();
      expect(openCamera).toHaveBeenCalledOnce();
      expect(now().camera).toBe(tracks.at(-1));
      calls.hangUp();
      expect(allStopped()).toBe(true);
    },
  );

  test.each([
    ["panggilan masih jalan", false],
    ["panggilan sudah berakhir", true],
  ])("replaceTrack gagal, %s: kamera barunya dihentikan", async (_, isOver) => {
    await dialled();
    let fail = () => {};
    const video = peer().transceivers[1] as Transceiver;
    video.sender.replaceTrack = () =>
      new Promise((_resolve, reject) => (fail = () => reject(new Error("gagal"))));
    const toggled = calls.toggleCamera();
    await settle();
    if (isOver) await ended("answered");
    fail();
    await toggled;
    expect(tracks.at(-1)).toMatchObject({ kind: "video", readyState: "ended" });
    expect(now().camera).toBeUndefined();
    expect(phase()).toBe(isOver ? "ended" : "ongoing");
  });

  test("panggilan berakhir saat gambar sedang diganti", async () => {
    await dialled();
    let release = () => {};
    const video = peer().transceivers[1] as Transceiver;
    video.sender.replaceTrack = () => new Promise((resolve) => (release = resolve));
    const toggled = calls.toggleCamera();
    await settle();
    await ended("answered");
    release();
    await toggled;
    expect(allStopped()).toBe(true);
  });

  test("kamera baru terbuka setelah panggilan berakhir", async () => {
    await dialled();
    let open = () => {};
    media.openCamera = () =>
      new Promise((resolve) => (open = () => resolve(asTrack(newTrack("video")))));
    const toggled = calls.toggleCamera();
    calls.hangUp();
    open();
    await toggled;
    expect(tracks).toHaveLength(2);
    expect(allStopped()).toBe(true);
  });
});

describe("isReady", () => {
  test("menelepon: false sampai mikrofon menyala", async () => {
    const permission = holdPermission();
    const started = calls.start(C1, "voice");
    expect(now().isReady).toBe(false);
    await permission.grant();
    await started;
    expect(now().isReady).toBe(true);
  });

  test("ditelepon: false selama berdering dan selama izin ditanyakan", async () => {
    const permission = holdPermission();
    await ring();
    expect(now().isReady).toBe(false);
    const answered = calls.answer();
    expect(now().isReady).toBe(false);
    await permission.grant();
    await answered;
    expect(now().isReady).toBe(true);
  });

  test("tetap false kalau izinnya ditolak", async () => {
    media.open = () => Promise.reject(new ShownError("Izin mikrofon ditolak."));
    await calls.start(C1, "voice");
    expect(now().isReady).toBe(false);
    await wait(3);
    await pickUp();
    expect(now()).toMatchObject({ phase: "incoming", isReady: false });
  });
});

describe("izin mikrofon ditolak", () => {
  test("tidak mengirim call:start, keterangan tampil lalu hilang sendiri", async () => {
    media.open = () => Promise.reject(new ShownError("Izin mikrofon ditolak."));
    await calls.start(C1, "voice");
    expect(socket.asked).toEqual([]);
    expect(phase()).toBe("ended");
    expect(describeCall(now())).toBe("Izin mikrofon ditolak.");
    await wait(2.4);
    expect(phase()).toBe("ended");
    await wait(0.1);
    expect(calls.current()).toBeUndefined();
  });
});

test("keterangan panjang tampil selama panjang teks × 70 ms", async () => {
  const text = "a".repeat(100);
  media.open = () => Promise.reject(new ShownError(text));
  await calls.start(C1, "voice");
  await wait(6.9);
  expect(now().ending).toBe(text);
  await wait(0.1);
  expect(calls.current()).toBeUndefined();
});

describe("call:ended", () => {
  test.each([
    ["answered", "Panggilan berakhir"],
    ["missed", "Tidak dijawab"],
    ["declined", "Panggilan ditolak"],
    ["busy", "Sedang di panggilan lain"],
  ] as const)("penelepon, %s → %s", async (outcome, text) => {
    await calls.start(C1, "voice");
    await ended(outcome);
    expect(now()).toMatchObject({ phase: "ended", ending: text });
    // Server sudah tahu.
    calls.hangUp();
    expect(calls.current()).toBeUndefined();
    expect(emitted("call:end")).toEqual([]);
  });

  test("setelah sempat berbicara, atau bagi yang ditelepon: hanya berakhir", async () => {
    await dialled();
    await ended("missed");
    expect(now().ending).toBe("Panggilan berakhir");
    calls.hangUp();
    await pickUp();
    await ended("missed");
    expect(now().ending).toBe("Panggilan berakhir");
  });

  test("ID lain diabaikan", async () => {
    await calls.start(C1, "voice");
    await ended("declined", uid("lain"));
    expect(phase()).toBe("ringing");
  });
});

describe("panggilan bertabrakan", () => {
  test("balasan busy dari server tampil", async () => {
    socket.reply = async () => refused("Sedang di panggilan lain.");
    await calls.start(C1, "voice");
    expect(now().ending).toBe("Sedang di panggilan lain.");
  });

  test("ditolak saat orang yang sama menelepon: yang masuk langsung ditampilkan", async () => {
    let answer = (_: CallReply) => {};
    socket.reply = () => new Promise((resolve) => (answer = resolve));
    const started = calls.start(C1, "voice");
    await settle();
    await ring(MASUK);
    expect(phase()).toBe("ringing");
    answer(refused("Sedang di panggilan lain."));
    await started;
    expect(now()).toMatchObject({ id: MASUK, phase: "incoming" });
    expect(allStopped()).toBe(true);
  });

  test("panggilan masuk kedua tidak mengganggu", async () => {
    await dialled();
    const { id } = now();
    const reply = await ring(MASUK_2, "video", C2);
    expect(reply).toHaveBeenCalled();
    expect(now()).toMatchObject({ id, phase: "ongoing" });
    // Sudah berhenti berdering sebelum panggilan ini selesai.
    await ended("missed", MASUK_2);
    calls.hangUp();
    expect(calls.current()).toBeUndefined();
  });
});

describe("sinyal", () => {
  test("jawaban dengan round lama diabaikan", async () => {
    await dial();
    await signal({ type: "restart" });
    expect(ofType("offer").map((each) => each.round)).toEqual([1, 2]);
    await signal({ type: "answer", round: 1, sdp: "lama" });
    expect(peer().remoteDescription).toBeNull();
    await signal(candidate("a"));
    await signal({ type: "answer", round: 2, sdp: "baru" });
    expect(peer().remoteDescription).toEqual({ type: "answer", sdp: "baru" });
    expect(peer().candidates).toEqual([{ candidate: "a" }]);
  });

  test("gagal dibuka atau ID lain: tetap berdering", async () => {
    await calls.start(C1, "voice");
    await signal("bukan JSON");
    await signal({ type: "camera", isOn: true }, uid("lain"));
    expect(phase()).toBe("ringing");
    expect(peers).toEqual([]);
  });

  test("asli tetapi jenisnya tak dikenal: menyambung, isinya dilewati", async () => {
    await dial();
    await signal({ type: "hologram" });
    await signal({ type: "offer", round: "satu" });
    expect(peer().remoteDescription).toBeNull();
    expect(phase()).toBe("connecting");
  });

  test("belum dianggap diangkat selama sinyalnya masih dibuka", async () => {
    await calls.start(C1, "voice");
    let release = () => {};
    sealer.state.opening = () => new Promise((resolve) => (release = resolve));
    await signal({ type: "camera", isOn: false });
    expect(phase()).toBe("ringing");
    release();
    await settle();
    expect(phase()).toBe("connecting");
  });

  test("diputar ulang atau bernomor mundur: diabaikan", async () => {
    await pickUp();
    await signal({ type: "offer", round: 1, sdp: "tawaran" }, now().id, 2);
    await signal(candidate("a"), now().id, 5);
    await signal(candidate("a"), now().id, 5);
    await signal(candidate("b"), now().id, 4);
    await signal({ type: "offer", round: 9, sdp: "lama" }, now().id, 2);
    await signal(candidate("c"), now().id, 6);
    expect(peer().candidates).toEqual([{ candidate: "a" }, { candidate: "c" }]);
    expect(ofType("answer")).toHaveLength(1);
  });

  const fireCandidates = (...names: string[]) => {
    for (const name of names) {
      peer().fire("icecandidate", { candidate: { toJSON: () => ({ candidate: name }) } });
    }
  };

  test("dikirim sesuai urutan walau penguncian pertama lambat", async () => {
    await dial();
    socket.sent = [];
    let delay = 100;
    sealer.state.sealing = () => {
      const current = delay;
      delay = 0;
      return new Promise((resolve) => setTimeout(resolve, current));
    };
    fireCandidates("a", "b", "c");
    await vi.advanceTimersByTimeAsync(99);
    expect(signals()).toEqual([]);
    await vi.advanceTimersByTimeAsync(10);
    expect(signals()).toEqual(["a", "b", "c"].map(candidate));
  });

  test("gagal mengunci satu sinyal tidak menghentikan yang berikutnya", async () => {
    await dial();
    socket.sent = [];
    let isFirst = true;
    sealer.state.sealing = async () => {
      const fails = isFirst;
      isFirst = false;
      if (fails) throw new Error("gagal");
    };
    fireCandidates("a", "b");
    await settle();
    expect(signals()).toEqual([candidate("b")]);
  });

  test("tidak dikirim setelah panggilan ditutup", async () => {
    let release = () => {};
    sealer.state.sealing = () => new Promise((resolve) => (release = resolve));
    await dial();
    fireCandidates("a");
    calls.hangUp();
    release();
    await settle();
    expect(emitted("call:signal")).toEqual([]);
  });

  test("kandidat sendiri diteruskan", async () => {
    await dial();
    peer().fire("icecandidate", { candidate: { toJSON: () => ({ candidate: "x" }) } });
    peer().fire("icecandidate", { candidate: null });
    await settle();
    expect(ofType("candidate")).toEqual([candidate("x")]);
  });

  test("suara dan gambar lawan; gambar hanya selama kameranya menyala", async () => {
    await dial();
    const [sound, picture] = [new Track("audio"), new Track("video")];
    peer().fire("track", { track: sound });
    peer().fire("track", { track: picture });
    expect(now().sound).toBe(sound);
    expect(now().picture).toBeUndefined();
    await signal({ type: "camera", isOn: true });
    expect(now().picture).toBe(picture);
    await signal({ type: "camera", isOn: false });
    expect(now().picture).toBeUndefined();
  });
});

describe("jaringan goyang", () => {
  test("penelepon: failed → tawaran baru dengan iceRestart, diulang tiap 10 detik", async () => {
    await dialled();
    peer().become("failed");
    await wait(0);
    expect(peer().offers).toEqual([{ iceRestart: false }, { iceRestart: true }]);
    expect(ofType("offer").at(-1)).toMatchObject({ round: 2 });
    await wait(10);
    expect(peer().offers).toHaveLength(3);
  });

  test("disconnected ditunggu 3 detik dulu", async () => {
    await dialled();
    peer().become("disconnected");
    await wait(2.9);
    expect(peer().offers).toHaveLength(1);
    await wait(0.1);
    expect(peer().offers).toHaveLength(2);
  });

  test("yang ditelepon meminta restart", async () => {
    await pickUp();
    peer().become("connected");
    peer().become("failed");
    await wait(0);
    expect(ofType("restart")).toHaveLength(1);
    expect(peer().offers).toEqual([]);
  });

  test("tidak pulih dalam 30 detik → berakhir", async () => {
    await dialled();
    peer().become("failed");
    await wait(29);
    expect(phase()).toBe("reconnecting");
    await wait(1);
    expect(now().ending).toBe("Sambungannya terputus");
    expect(emitted("call:end")).toHaveLength(1);
  });
});

describe("tombol", () => {
  test("toggleMute", async () => {
    await dialled();
    const [microphone] = tracks;
    calls.toggleMute();
    expect([now().isMuted, microphone?.enabled]).toEqual([true, false]);
    calls.toggleMute();
    expect([now().isMuted, microphone?.enabled]).toEqual([false, true]);
  });

  test("toggleCamera: menyala, lalu mati benar-benar stop dan lawan diberi tahu", async () => {
    await dialled();
    const sender = (peer().transceivers[1] as Transceiver).sender;
    await calls.toggleCamera();
    const camera = tracks.at(-1) as Track;
    expect(now().camera).toBe(camera);
    expect(sender.track).toBe(camera);
    await settle();
    expect(ofType("camera").at(-1)).toEqual({ type: "camera", isOn: true });

    await calls.toggleCamera();
    await settle();
    expect(camera.readyState).toBe("ended");
    expect(now().camera).toBeUndefined();
    expect(sender.track).toBeNull();
    expect(ofType("camera").at(-1)).toEqual({ type: "camera", isOn: false });
  });

  test("switchCamera: kamera lama diganti", async () => {
    await dialled("video");
    const old = now().camera as unknown as Track;
    const openCamera = vi.fn(async () => asTrack(newTrack("video")));
    media.openCamera = openCamera;
    await calls.switchCamera();
    expect(openCamera).toHaveBeenCalledWith(old);
    expect(old.readyState).toBe("ended");
    expect(now().camera).toBe(tracks.at(-1));
    expect((peer().transceivers[1] as Transceiver).sender.track).toBe(tracks.at(-1));
  });

  test("gagal membuka kamera: error, panggilan tetap jalan", async () => {
    await dialled();
    media.openCamera = () => Promise.reject(new ShownError("Izin kamera ditolak."));
    await calls.toggleCamera();
    expect(now()).toMatchObject({ phase: "ongoing", error: "Izin kamera ditolak." });
    expect(now().camera).toBeUndefined();
  });

  test("gagal berganti setelah yang lama mati: kamera dikosongkan", async () => {
    await dialled("video");
    media.openCamera = (current) => {
      current?.stop();
      return Promise.reject(new ShownError("Kameranya tidak bisa dipakai."));
    };
    await calls.switchCamera();
    await settle();
    expect(now()).toMatchObject({ phase: "ongoing", error: "Kameranya tidak bisa dipakai." });
    expect(now().camera).toBeUndefined();
    expect(ofType("camera").at(-1)).toEqual({ type: "camera", isOn: false });
  });
});

describe("soket tersambung lagi", () => {
  const reconnect = async () => {
    socket.receive("disconnect");
    socket.receive("connect");
    await settle();
  };
  const resumes = () => socket.asked.filter(([event]) => event === "call:resume");

  test("call:resume dikirim, panggilannya jalan terus", async () => {
    await dialled();
    await reconnect();
    expect(resumes()).toEqual([["call:resume", now().id]]);
    expect(phase()).toBe("ongoing");
    expect(peer().offers).toHaveLength(1);
  });

  test("sambungan antarperangkat ikut putus: dicari lagi", async () => {
    await dialled();
    peer().connectionState = "disconnected";
    await reconnect();
    expect(peer().offers).toHaveLength(2);
  });

  test("server menjawab sudah berakhir: selesai", async () => {
    await dialled();
    socket.reply = async () => refused("Sudah berakhir.");
    await reconnect();
    expect(now()).toMatchObject({ phase: "ended", ending: "Panggilan berakhir" });
    expect(allStopped()).toBe(true);
  });

  test("tidak dijawab: tetap jalan", async () => {
    await dialled();
    socket.reply = () => Promise.reject(new Error("timeout"));
    await reconnect();
    expect(phase()).toBe("ongoing");
    expect(allStopped()).toBe(false);
  });

  test("tanpa panggilan, tidak ada yang dikirim", async () => {
    await reconnect();
    expect(socket.asked).toEqual([]);
  });
});

describe("leave", () => {
  test("yang masih berdering tidak mengirim call:end", async () => {
    await ring();
    calls.leave();
    expect(calls.current()).toBeUndefined();
    expect(socket.sent).toEqual([]);
  });

  test("yang sedang berjalan mengirim call:end", async () => {
    await dialled();
    const { id } = now();
    calls.leave();
    expect(emitted("call:end")).toEqual([["call:end", id]]);
    expect(calls.current()).toBeUndefined();
  });
});

test("tanpa media: tidak didukung, panggilan masuk diabaikan tapi tetap dibalas", async () => {
  calls = create(false);
  expect(calls.isSupported).toBe(false);
  const reply = await ring();
  expect(reply).toHaveBeenCalledWith({ visible: true });
  expect(calls.current()).toBeUndefined();
});

test("subscribe: diberi tahu setiap berubah sampai berhenti", async () => {
  const listener = vi.fn();
  const stop = calls.subscribe(listener);
  await ring();
  expect(listener).toHaveBeenCalledOnce();
  stop();
  calls.hangUp();
  expect(listener).toHaveBeenCalledOnce();
});

test.each([
  ["incoming", "voice", "Panggilan suara masuk"],
  ["incoming", "video", "Panggilan video masuk"],
  ["ringing", "voice", "Memanggil"],
  ["connecting", "voice", "Menghubungkan"],
  ["reconnecting", "voice", "Menyambungkan lagi"],
  ["ongoing", "voice", undefined],
] as const)("describeCall %s %s → %s", (phase, kind, text) => {
  expect(describeCall({ kind, phase })).toBe(text);
});
