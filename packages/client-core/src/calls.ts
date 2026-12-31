import {
  type CallKind,
  type CallOutcome,
  type CallReply,
  type ClientEvents,
  type IceServer,
  type IncomingCall,
  RING_SECONDS,
  type ServerEvents,
} from "@chatara/shared";
import type { Socket } from "socket.io-client";
import { z } from "zod";
import { ShownError } from "./api.ts";
import { listen } from "./events.ts";
import { createId } from "./id.ts";
import type { Signals } from "./signals.ts";

const REPLY_TIMEOUT_MS = 10_000;
/** Batas untuk tersambung, juga untuk tersambung lagi setelah terputus. */
const CONNECT_TIMEOUT_MS = 30_000;
/** Jaringan yang goyang sering pulih sendiri dalam waktu ini. */
const RECOVER_AFTER_MS = 3000;
/** Setelah tersambung lagi, server segera mengabarkan panggilan yang masih berdering. */
const CONFIRM_MS = 5000;
/** Mencari jalur lewat server TURN bisa makan beberapa detik, jadi jangan buru-buru diulang. */
const RECOVER_EVERY_MS = 10_000;
/** Cukup untuk membaca keterangannya, juga yang panjang seperti izin mikrofon ditolak. */
const readingMs = (text: string) => Math.max(2500, text.length * 70);

/** Kamera, mikrofon, dan WebRTC milik platformnya. Kegagalannya berupa `ShownError`. */
export interface CallMedia {
  /** Menyalakan mikrofon, dan kameranya untuk video call. Izinnya diminta kalau belum ada. */
  open(kind: CallKind): Promise<MediaStreamTrack[]>;
  /** Menyalakan kamera, atau kamera lain kalau `current` sedang dipakai. */
  openCamera(current?: MediaStreamTrack): Promise<MediaStreamTrack>;
  connect(config: RTCConfiguration): RTCPeerConnection;
}

/**
 * - `incoming`: berdering di sini.
 * - `ringing`: berdering di tempat lawan bicara.
 */
export type CallPhase =
  "incoming" | "ringing" | "connecting" | "ongoing" | "reconnecting" | "ended";

/** Panggilan di perangkat ini, seperti yang ditampilkan. Selalu diganti utuh, tidak diubah. */
export interface Call {
  id: string;
  conversationId: string;
  kind: CallKind;
  phase: CallPhase;
  /** Saat pertama tersambung, dalam milidetik. */
  connectedAt?: number;
  /** Mikrofonnya sudah menyala, jadi tombol mikrofon dan kamera bisa dipakai. */
  isReady: boolean;
  isMuted: boolean;
  /** Kamera sendiri. Kosong selama mati. */
  camera?: MediaStreamTrack | undefined;
  /** Suara lawan bicara. */
  sound?: MediaStreamTrack | undefined;
  /** Kamera lawan bicara. Kosong selama mati. */
  picture?: MediaStreamTrack | undefined;
  /** Kegagalan yang tidak mengakhiri panggilan, contohnya izin kamera ditolak. */
  error?: string | undefined;
  /** Kenapa panggilannya berakhir. */
  ending?: string;
}

/**
 * Isi `call:signal`. `round` menandai jawaban untuk tawaran yang mana, karena tawarannya diulang
 * setiap jaringannya berganti.
 */
const signalSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("offer"), round: z.number(), sdp: z.string() }),
  z.object({ type: z.literal("answer"), round: z.number(), sdp: z.string() }),
  z.object({
    type: z.literal("candidate"),
    candidate: z.object({
      candidate: z.string(),
      sdpMid: z.string().nullish(),
      sdpMLineIndex: z.number().nullish(),
      usernameFragment: z.string().nullish(),
    }),
  }),
  /** Dari yang ditelepon. Tawaran hanya dibuat penelepon, supaya tidak pernah bertabrakan. */
  z.object({ type: z.literal("restart") }),
  z.object({ type: z.literal("camera"), isOn: z.boolean() }),
]);
type Signal = z.infer<typeof signalSchema>;

const endings: Record<CallOutcome, string> = {
  answered: "Panggilan berakhir",
  missed: "Tidak dijawab",
  declined: "Panggilan ditolak",
  busy: "Sedang di panggilan lain",
};

const messageOf = (error: unknown) =>
  error instanceof ShownError ? error.message : "Panggilannya gagal. Cek internet kamu.";

const findVideo = (peer: RTCPeerConnection | undefined) =>
  peer?.getTransceivers().find(({ receiver }) => receiver.track.kind === "video");

/** Yang hanya ada selama panggilannya berjalan. */
interface Session {
  isCaller: boolean;
  /** Server sudah mencatat perangkat ini di panggilannya. */
  isKnown: boolean;
  iceServers: IceServer[];
  microphone?: MediaStreamTrack | undefined;
  peer?: RTCPeerConnection;
  round: number;
  /** Datang lebih dulu daripada tawaran atau jawabannya. */
  candidates: RTCIceCandidateInit[];
  picture?: MediaStreamTrack;
  isPictureOn: boolean;
  /** Sinyal dikerjakan satu per satu, sesuai urutan datangnya. */
  work: Promise<unknown>;
  /** Yang dikirim juga dikunci satu per satu. */
  outgoing: Promise<unknown>;
  /** Nomor sinyal terakhir yang dikirim dan diterima. */
  sent: number;
  received: number;
  limit?: ReturnType<typeof setTimeout>;
  recovery?: ReturnType<typeof setTimeout>;
}

/** Telepon dan video call 1-on-1. Hanya satu panggilan dalam satu waktu. */
export function createCalls(
  socket: Socket<ServerEvents, ClientEvents>,
  {
    media,
    isVisible,
    signals,
  }: { media: CallMedia | undefined; isVisible: () => boolean; signals: Signals },
) {
  const listeners = new Set<() => void>();
  let call: Call | undefined;
  let session: Session | undefined;
  /** Panggilan masuk yang datang tepat saat perangkat ini juga mulai menelepon. */
  let waiting: IncomingCall | undefined;
  let endingTimer: ReturnType<typeof setTimeout> | undefined;

  function show(next: Call | undefined) {
    call = next;
    for (const listener of listeners) listener();
  }
  const update = (changes: Partial<Call>) => {
    if (call) show({ ...call, ...changes });
  };

  function begin(next: Pick<Call, "id" | "conversationId" | "kind" | "phase">): Session {
    clearTimeout(endingTimer);
    session = {
      isCaller: next.phase === "ringing",
      isKnown: false,
      iceServers: [],
      round: 0,
      candidates: [],
      isPictureOn: false,
      work: Promise.resolve(),
      outgoing: Promise.resolve(),
      sent: 0,
      received: 0,
    };
    show({ ...next, isReady: false, isMuted: false });
    return session;
  }

  /** Mematikan mikrofon, kamera, dan sambungannya. */
  function release() {
    clearTimeout(session?.limit);
    clearTimeout(session?.recovery);
    session?.peer?.close();
    session?.microphone?.stop();
    call?.camera?.stop();
    session = undefined;
  }

  function dismiss() {
    clearTimeout(endingTimer);
    release();
    show(undefined);
    if (waiting) receive(waiting);
  }

  /** Tampil sebentar, lalu hilang sendiri. */
  function finish(ending: string) {
    if (!call || call.phase === "ended") return;
    release();
    update({
      phase: "ended",
      ending,
      camera: undefined,
      sound: undefined,
      picture: undefined,
      error: undefined,
    });
    endingTimer = setTimeout(dismiss, readingMs(ending));
  }

  /** Diakhiri dari perangkat ini. Server mengabaikannya kalau sudah berakhir. */
  function hangUp(ending?: string) {
    if (!call) return;
    if (call.phase !== "ended") socket.emit("call:end", call.id);
    if (ending) finish(ending);
    else dismiss();
  }

  async function request(
    current: Session,
    ask: (server: ReturnType<typeof socket.timeout>) => Promise<CallReply>,
  ) {
    const reply = await ask(socket.timeout(REPLY_TIMEOUT_MS));
    if (!reply.ok) throw new ShownError(reply.message);
    current.iceServers = reply.iceServers;
    current.isKnown = true;
  }

  /** Yang gagal dikirim tidak diulang satu per satu, tetapi lewat `recoverIn`. */
  function send(signal: Signal) {
    const current = session;
    if (!call || !current || !socket.connected) return;
    const { id, conversationId } = call;
    current.sent += 1;
    const number = current.sent;
    current.outgoing = current.outgoing
      .then(async () => {
        if (current !== session) return;
        const data = await signals.seal({ id, conversationId }, number, signal);
        if (current === session) socket.emit("call:signal", { callId: id, data });
      })
      .catch(() => {});
  }
  const reportCamera = () => send({ type: "camera", isOn: call?.camera !== undefined });

  /** Hasilnya `false` kalau panggilannya sudah berakhir selama izinnya diminta. */
  async function openMedia(current: Session, kind: CallKind) {
    if (!media) return false;
    const tracks = await media.open(kind);
    if (current !== session) {
      for (const track of tracks) track.stop();
      return false;
    }
    current.microphone = tracks.find((track) => track.kind === "audio");
    update({ isReady: true, camera: tracks.find((track) => track.kind === "video") });
    return true;
  }

  /** Kabar berakhirnya bisa hilang di jalan. */
  function limitRinging(current: Session, ms = (RING_SECONDS + 5) * 1000) {
    clearTimeout(current.limit);
    current.limit = setTimeout(dismiss, ms);
  }

  function limitConnecting(current: Session) {
    current.limit ??= setTimeout(
      () =>
        hangUp(call?.connectedAt ? "Sambungannya terputus" : "Tidak bisa tersambung. Coba lagi"),
      CONNECT_TIMEOUT_MS,
    );
  }

  /** Mencari jalur baru, diulang sampai tersambung. */
  function recoverIn(current: Session, ms: number) {
    clearTimeout(current.recovery);
    current.recovery = setTimeout(() => {
      if (current.isCaller) enqueue(current, () => offer(current));
      else send({ type: "restart" });
      recoverIn(current, RECOVER_EVERY_MS);
    }, ms);
  }

  function handleState(current: Session) {
    const state = current.peer?.connectionState;
    if (current !== session || !state) return;
    if (state === "connected") {
      clearTimeout(current.limit);
      clearTimeout(current.recovery);
      current.limit = undefined;
      update({ phase: "ongoing", connectedAt: call?.connectedAt ?? Date.now() });
    } else if (state === "disconnected" || state === "failed") {
      if (call?.connectedAt) update({ phase: "reconnecting" });
      limitConnecting(current);
      recoverIn(current, state === "failed" ? 0 : RECOVER_AFTER_MS);
    }
  }

  /** Sudah diangkat: menyiapkan sambungan langsung antara dua perangkat. */
  function connect(current: Session) {
    if (!media || current.peer) return;
    const { iceServers, isCaller, microphone } = current;
    const peer = media.connect({ iceServers, bundlePolicy: "max-bundle" });
    current.peer = peer;
    peer.addEventListener("icecandidate", ({ candidate }) => {
      if (candidate && current === session) {
        send({ type: "candidate", candidate: candidate.toJSON() as { candidate: string } });
      }
    });
    peer.addEventListener("track", ({ track }) => {
      if (current !== session) return;
      if (track.kind === "audio") return update({ sound: track });
      current.picture = track;
      if (current.isPictureOn) update({ picture: track });
    });
    peer.addEventListener("connectionstatechange", () => handleState(current));

    update({ phase: "connecting", error: undefined });
    limitConnecting(current);
    recoverIn(current, RECOVER_EVERY_MS);
    if (!isCaller) return;
    // Tempat untuk gambar selalu disiapkan, supaya kamera bisa dinyalakan kapan saja.
    peer.addTransceiver(microphone ?? "audio", { direction: "sendrecv" });
    peer.addTransceiver(call?.camera ?? "video", { direction: "sendrecv" });
    enqueue(current, () => offer(current));
  }

  async function offer(current: Session) {
    const { peer } = current;
    if (!peer) return;
    current.round += 1;
    const { round } = current;
    const description = await peer.createOffer({ iceRestart: round > 1 });
    await peer.setLocalDescription(description);
    send({ type: "offer", round, sdp: description.sdp ?? "" });
    reportCamera();
  }

  async function accept(current: Session, { round, sdp }: Extract<Signal, { type: "offer" }>) {
    const { peer, microphone } = current;
    if (!peer) return;
    await peer.setRemoteDescription({ type: "offer", sdp });
    for (const transceiver of peer.getTransceivers()) {
      transceiver.direction = "sendrecv";
      const own = transceiver.receiver.track.kind === "audio" ? microphone : call?.camera;
      await transceiver.sender.replaceTrack(own ?? null);
    }
    await addCandidates(current);
    const description = await peer.createAnswer();
    await peer.setLocalDescription(description);
    send({ type: "answer", round, sdp: description.sdp ?? "" });
    reportCamera();
  }

  async function addCandidates({ peer, candidates }: Session) {
    for (const candidate of candidates.splice(0)) {
      // Alamat dari jalur yang sudah diganti ditolak, dan itu tidak apa-apa.
      await peer?.addIceCandidate(candidate).catch(() => {});
    }
  }

  async function handleSignal(current: Session, signal: Signal) {
    const { peer, isCaller } = current;
    if (!peer) return;
    switch (signal.type) {
      case "offer":
        if (!isCaller) await accept(current, signal);
        return;
      case "answer":
        if (!isCaller || signal.round !== current.round) return;
        if (peer.signalingState !== "have-local-offer") return;
        await peer.setRemoteDescription({ type: "answer", sdp: signal.sdp });
        return addCandidates(current);
      case "candidate":
        current.candidates.push(signal.candidate);
        if (peer.remoteDescription) await addCandidates(current);
        return;
      case "restart":
        if (isCaller) await offer(current);
        return;
      case "camera":
        current.isPictureOn = signal.isOn;
        update({ picture: signal.isOn ? current.picture : undefined });
    }
  }

  /** Yang gagal tidak menghentikan antreannya. Sambungannya dicoba lagi lewat `recoverIn`. */
  function enqueue(current: Session, task: () => Promise<unknown>) {
    current.work = current.work
      .then(() => (current === session ? task() : undefined))
      .catch(() => {});
  }

  function receive(incoming: IncomingCall) {
    waiting = undefined;
    if (!media) return;
    if (call?.id === incoming.id) {
      if (session && !session.isKnown) limitRinging(session);
      return;
    }
    if (call && call.phase !== "ended") {
      waiting = incoming;
      return;
    }
    const { id, conversationId, kind } = incoming;
    limitRinging(begin({ id, conversationId, kind, phase: "incoming" }));
  }

  listen(socket, "call:incoming", (incoming, reply) => {
    reply({ visible: isVisible() });
    receive(incoming);
  });

  listen(socket, "call:answered", (id) => {
    if (session && call?.id === id && call.phase === "ringing") connect(session);
  });

  listen(socket, "call:signal", ({ callId, data }) => {
    if (!session || call?.id !== callId) return;
    const { conversationId } = call;
    const current = session;
    enqueue(current, async () => {
      const opened = await signals.open({ id: callId, conversationId }, data);
      // Yang nomornya mundur adalah sinyal lama yang diputar ulang.
      if (!opened || opened.number <= current.received || current !== session) return;
      current.received = opened.number;
      // Kabar diangkatnya terlewat, contohnya karena jaringannya sedang berganti.
      if (call?.phase === "ringing") connect(current);
      // Yang tidak dikenali datang dari aplikasi versi baru, jadi dilewati.
      const signal = signalSchema.safeParse(opened.content).data;
      if (signal) await handleSignal(current, signal);
    });
  });

  listen(socket, "call:ended", ({ callId, outcome }) => {
    if (waiting?.id === callId) waiting = undefined;
    if (call?.id !== callId) return;
    // Juga saat diangkat di perangkat lain.
    if (call.phase === "incoming") dismiss();
    // Yang ditelepon tidak perlu tahu kenapa, apalagi kalau sudah sempat berbicara.
    else finish(endings[session?.isCaller && !call.connectedAt ? outcome : "answered"]);
  });

  socket.on("disconnect", () => {
    // Kalau masih berdering, server mengabarkannya lagi setelah tersambung.
    waiting = undefined;
  });

  // Suaranya langsung antarperangkat, jadi tetap jalan walau sambungan ke server sempat putus.
  socket.on("connect", () => {
    const current = session;
    if (!call || !current) return;
    // Bisa sudah berakhir selama terputus. HP yang baru dibangunkan selalu terputus dulu, jadi
    // deringnya tidak boleh langsung dihentikan.
    if (call.phase === "incoming") limitRinging(current, CONFIRM_MS);
    if (!current.isKnown) return;
    const { id } = call;
    request(current, (server) => server.emitWithAck("call:resume", id)).then(
      () => {
        if (current !== session || !current.peer) return;
        if (current.peer.connectionState !== "connected") recoverIn(current, 0);
        else reportCamera();
      },
      (error) => {
        // Yang tidak dijawab dicoba lagi saat tersambung berikutnya.
        if (current === session && error instanceof ShownError) finish(endings.answered);
      },
    );
  });

  /** Mengganti gambar yang dikirim. Tanpa `open`, kameranya dimatikan. */
  async function changeCamera(open?: () => Promise<MediaStreamTrack>) {
    const current = session;
    // Belum bisa selama izin mikrofonnya masih ditanyakan.
    if (!current?.microphone) return;
    let camera: MediaStreamTrack | undefined;
    try {
      camera = await open?.();
      await findVideo(current.peer)?.sender.replaceTrack(camera ?? null);
      // Panggilannya bisa berakhir selama menunggu.
      if (current !== session) return camera?.stop();
      if (call?.camera !== camera) call?.camera?.stop();
      update({ camera, error: undefined });
      reportCamera();
    } catch (error) {
      camera?.stop();
      if (current !== session) return;
      // Berpindah kamera mematikan yang lama lebih dulu.
      const isDead = call?.camera?.readyState === "ended";
      update({ error: messageOf(error), ...(isDead && { camera: undefined }) });
      reportCamera();
    }
  }

  return {
    /** `false` kalau perangkat ini tidak bisa menelepon. */
    isSupported: media !== undefined,

    current: () => call,

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async start(conversationId: string, kind: CallKind) {
      if (call && call.phase !== "ended") return;
      const id = createId();
      const current = begin({ id, conversationId, kind, phase: "ringing" });
      try {
        if (!(await openMedia(current, kind))) return;
        if (!socket.connected) throw new ShownError("Tidak ada jaringan. Coba lagi sebentar.");
        await request(current, (server) =>
          server.emitWithAck("call:start", { id, conversationId, kind }),
        );
        // Dibatalkan selama menunggu jawaban server.
        if (current !== session) socket.emit("call:end", id);
      } catch (error) {
        // Ditolak karena orangnya juga sedang menelepon ke sini: langsung tampilkan yang masuk.
        if (current === session) hangUp(waiting ? undefined : messageOf(error));
      }
    },

    async answer() {
      const current = session;
      if (!current || call?.phase !== "incoming") return;
      const { id, kind } = call;
      update({ phase: "connecting", error: undefined });
      try {
        if (!(await openMedia(current, kind))) return;
      } catch (error) {
        // Tetap berdering, supaya bisa dicoba lagi atau diangkat di perangkat lain.
        if (current === session) update({ phase: "incoming", error: messageOf(error) });
        return;
      }
      clearTimeout(current.limit);
      try {
        // Kalau sedang terputus, dikirim begitu tersambung.
        await request(current, (server) => server.emitWithAck("call:answer", id));
        if (current !== session) return;
        clearTimeout(current.limit);
        current.limit = undefined;
        connect(current);
      } catch (error) {
        if (current === session) hangUp(messageOf(error));
      }
    },

    /** Menutup, membatalkan, atau menolak. */
    hangUp: () => hangUp(),

    /** Aplikasinya ditutup. Yang masih berdering di sini tidak ikut ditolak di perangkat lain. */
    leave() {
      waiting = undefined;
      if (call?.phase === "incoming") dismiss();
      else hangUp();
    },

    toggleMute() {
      const { microphone } = session ?? {};
      if (!microphone || !call) return;
      microphone.enabled = call.isMuted;
      update({ isMuted: !call.isMuted });
    },

    toggleCamera: () => changeCamera(call?.camera ? undefined : () => openCamera()),
    /** Depan atau belakang di HP, atau kamera lain di komputer. */
    switchCamera: () => changeCamera(() => openCamera(call?.camera)),
  };

  function openCamera(current?: MediaStreamTrack) {
    if (!media) throw new ShownError("Kamera tidak tersedia.");
    return media.openCamera(current);
  }
}

export type Calls = ReturnType<typeof createCalls>;

/** Keterangan di bawah nama lawan bicara. Selama berbicara, isinya lama panggilan. */
export function describeCall({
  phase,
  kind,
  ending,
}: Pick<Call, "phase" | "kind" | "ending">): string | undefined {
  switch (phase) {
    case "incoming":
      return kind === "video" ? "Panggilan video masuk" : "Panggilan suara masuk";
    case "ringing":
      return "Memanggil";
    case "connecting":
      return "Menghubungkan";
    case "reconnecting":
      return "Menyambungkan lagi";
    case "ended":
      return ending;
    case "ongoing":
      return undefined;
  }
}
