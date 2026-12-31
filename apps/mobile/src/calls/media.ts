import { type CallMedia, ShownError } from "@chatara/client-core";
// biome-ignore lint/correctness/useReactNativePlatformComponents: aplikasinya baru ada untuk Android
import { PermissionsAndroid } from "react-native";
import { MediaStream, mediaDevices, RTCPeerConnection } from "react-native-webrtc";

const { PERMISSIONS, RESULTS } = PermissionsAndroid;
const microphone = PERMISSIONS.RECORD_AUDIO;
const camera = PERMISSIONS.CAMERA;
const picture = { width: 1280, height: 720, frameRate: 30 };

const refused = (name: string) =>
  new ShownError(`Izin ${name} ditolak. Izinkan dulu lewat pengaturan aplikasi di HP.`);

// Bentuknya sama dengan milik browser, hanya tipenya yang ditulis terpisah.
type Track = Awaited<ReturnType<typeof mediaDevices.getUserMedia>>["_tracks"][number];
const toWeb = (track: Track) => track as unknown as MediaStreamTrack;
const toNative = (track: MediaStreamTrack) => track as unknown as Track;

/** Wadah dari gambar yang sedang tampil. */
const shown = new Set<MediaStream>();

function hide(stream: MediaStream) {
  if (shown.delete(stream)) stream.release(false);
}

/**
 * Harus dipanggil sebelum kamera atau sambungannya dilepas. Aplikasinya langsung mati kalau yang
 * dilepas belakangan adalah wadahnya.
 */
function hideAll(isLeaving: (track: Track) => boolean) {
  for (const stream of [...shown]) {
    if (stream.getTracks().some(isLeaving)) hide(stream);
  }
}

/** Menyiapkan gambar untuk `RTCView`. */
export function showPicture(track: MediaStreamTrack) {
  const stream = new MediaStream([toNative(track)]);
  shown.add(stream);
  return { url: stream.toURL(), hide: () => hide(stream) };
}

async function openTracks(constraints: Parameters<typeof mediaDevices.getUserMedia>[0]) {
  const stream = await mediaDevices.getUserMedia(constraints);
  const tracks = stream.getTracks();
  // Hanya isinya yang dipakai.
  stream.release(false);
  return tracks.map((track) => {
    // Di sini, track yang dihentikan masih memegang mikrofon atau kameranya sampai dilepas.
    const stop = track.stop.bind(track);
    track.stop = () => {
      stop();
      hideAll((other) => other === track);
      track.release();
    };
    return toWeb(track);
  });
}

/** Apakah ada kamera lain untuk dipilih. */
export async function hasOtherCamera() {
  const devices = (await mediaDevices.enumerateDevices()) as { kind: string }[];
  return devices.filter(({ kind }) => kind === "videoinput").length > 1;
}

export const callMedia: CallMedia = {
  async open(kind) {
    const wanted = kind === "video" ? [microphone, camera] : [microphone];
    const answers = await PermissionsAndroid.requestMultiple(wanted);
    if (answers[microphone] !== RESULTS.GRANTED) throw refused("mikrofon");
    if (kind === "video" && answers[camera] === RESULTS.GRANTED) {
      try {
        return await openTracks({ audio: true, video: { ...picture, facingMode: "user" } });
      } catch {
        // Tanpa kamera pun tetap bisa berbicara.
      }
    }
    return openTracks({ audio: true }).catch(() => {
      throw new ShownError("Mikrofonnya tidak bisa dipakai. Coba lagi sebentar.");
    });
  },

  async openCamera(current) {
    if ((await PermissionsAndroid.request(camera)) !== RESULTS.GRANTED) throw refused("kamera");
    try {
      if (current) {
        const facingMode = current.getSettings().facingMode === "user" ? "environment" : "user";
        await toNative(current).applyConstraints({ ...picture, facingMode });
        return current;
      }
      const [track] = await openTracks({ video: { ...picture, facingMode: "user" } });
      return track as MediaStreamTrack;
    } catch {
      throw new ShownError(
        "Kameranya tidak bisa dipakai. Cek apakah sedang dipakai aplikasi lain.",
      );
    }
  },

  connect(config) {
    const peer = new RTCPeerConnection(
      config as ConstructorParameters<typeof RTCPeerConnection>[0],
    );
    const close = peer.close.bind(peer);
    peer.close = () => {
      hideAll(({ remote }) => remote);
      close();
    };
    return peer as unknown as globalThis.RTCPeerConnection;
  },
};
