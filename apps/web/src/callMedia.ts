import type { CallMedia } from "@chatara/client-core";
import { openDevice } from "./devices.ts";

const picture = { width: { ideal: 1280 }, height: { ideal: 720 } };

async function listCameras() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter(({ kind }) => kind === "videoinput");
}

/** Apakah ada kamera lain untuk dipilih. */
export const hasOtherCamera = async () => (await listCameras()).length > 1;

/** Kamera setelah yang sedang dipakai: depan atau belakang di HP, dan bergiliran di komputer. */
async function nextCamera(current: MediaStreamTrack): Promise<MediaTrackConstraints> {
  const { facingMode, deviceId } = current.getSettings();
  if (facingMode) return { facingMode: facingMode === "user" ? "environment" : "user" };
  const cameras = await listCameras();
  const index = cameras.findIndex((camera) => camera.deviceId === deviceId);
  const next = cameras[(index + 1) % cameras.length];
  return next ? { deviceId: { exact: next.deviceId } } : {};
}

const media: CallMedia = {
  async open(kind) {
    if (kind === "video") {
      try {
        // Diminta sekaligus, supaya izinnya cukup ditanyakan sekali.
        const both = { audio: true, video: { ...picture, facingMode: "user" } };
        return (await navigator.mediaDevices.getUserMedia(both)).getTracks();
      } catch {
        // Tanpa kamera pun tetap bisa berbicara.
      }
    }
    return (await openDevice("mikrofon", { audio: true })).getTracks();
  },

  async openCamera(current) {
    const choice = current ? await nextCamera(current) : { facingMode: "user" };
    // Banyak HP tidak bisa menyalakan dua kamera sekaligus.
    current?.stop();
    const stream = await openDevice("kamera", { video: { ...picture, ...choice } });
    return stream.getVideoTracks()[0] as MediaStreamTrack;
  },

  connect: (config) => new RTCPeerConnection(config),
};

/** Kosong di browser lama dan di alamat tanpa HTTPS. */
export const callMedia =
  "RTCPeerConnection" in window && navigator.mediaDevices ? media : undefined;
