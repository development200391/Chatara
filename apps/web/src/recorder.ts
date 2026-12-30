import { ShownError, VOICE_MAX, type Voice } from "@chatara/client-core";

/** Yang bisa diputar di semua perangkat, termasuk iPhone, didahulukan. */
const formats: { type: string; mime: Voice["mime"] }[] = [
  { type: "audio/mp4;codecs=mp4a.40.2", mime: "audio/mp4" },
  { type: "audio/webm;codecs=opus", mime: "audio/webm" },
];

const format =
  "MediaRecorder" in window && navigator.mediaDevices
    ? formats.find(({ type }) => MediaRecorder.isTypeSupported(type))
    : undefined;

export const canRecord = format !== undefined;

export interface Recording {
  blob: Blob;
  mime: Voice["mime"];
  /** Dalam detik. */
  duration: number;
}

export interface Recorder {
  /** Lama rekaman sejauh ini, dalam detik. */
  seconds: () => number;
  stop: () => Promise<Recording>;
  cancel: () => void;
}

/** Meminta izin mikrofon kalau belum, lalu langsung merekam. */
export async function startRecording(): Promise<Recorder> {
  if (!format) throw new ShownError("Browser ini tidak bisa merekam suara.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((error) => {
    throw new ShownError(
      error instanceof DOMException && error.name === "NotAllowedError"
        ? "Izin mikrofon ditolak. Izinkan dulu lewat pengaturan situs di browser kamu."
        : "Mikrofonnya tidak bisa dipakai. Cek apakah sudah tersambung.",
    );
  });
  // Lampu mikrofon di browser baru mati setelah ini.
  const release = () => {
    clearTimeout(limit);
    for (const track of stream.getTracks()) track.stop();
  };

  const recorder = new MediaRecorder(stream, {
    mimeType: format.type,
    audioBitsPerSecond: 48_000,
  });
  const parts: Blob[] = [];
  recorder.addEventListener("dataavailable", ({ data }) => parts.push(data));
  recorder.start();
  const startedAt = performance.now();
  const seconds = () => Math.min(VOICE_MAX, (performance.now() - startedAt) / 1000);
  // Tidak dikirim sendiri. Rekamannya menunggu sampai pengguna menekan Kirim.
  const limit = setTimeout(() => {
    if (recorder.state === "recording") recorder.pause();
  }, VOICE_MAX * 1000);

  return {
    seconds,
    async stop() {
      const duration = Math.round(seconds() * 10) / 10;
      // Bisa sudah berhenti sendiri, contohnya karena mikrofonnya dicabut.
      if (recorder.state !== "inactive") {
        const stopped = new Promise((resolve) => recorder.addEventListener("stop", resolve));
        recorder.stop();
        await stopped;
      }
      release();
      return { blob: new Blob(parts, { type: format.mime }), mime: format.mime, duration };
    },
    cancel() {
      if (recorder.state !== "inactive") recorder.stop();
      release();
    },
  };
}
