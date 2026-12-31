import { ShownError } from "@chatara/client-core";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { callMedia, hasOtherCamera } from "../src/callMedia.ts";

const devices = vi.hoisted(() => {
  const devices = { getUserMedia: vi.fn(), enumerateDevices: vi.fn() };
  // Dibaca sekali saat `callMedia.ts` dimuat.
  vi.stubGlobal("window", { RTCPeerConnection: class {} });
  vi.stubGlobal("navigator", { mediaDevices: devices });
  return devices;
});
afterAll(() => vi.unstubAllGlobals());

const track = (kind: "audio" | "video", settings: MediaTrackSettings = {}) =>
  ({ kind, stop: vi.fn(), getSettings: () => settings }) as unknown as MediaStreamTrack;
const stream = (...tracks: MediaStreamTrack[]) => ({
  getTracks: () => tracks,
  getVideoTracks: () => tracks.filter((each) => each.kind === "video"),
});
const denied = () => new DOMException("ditolak", "NotAllowedError");
const cameras = (...ids: string[]) => [
  { kind: "audioinput", deviceId: "mik" },
  ...ids.map((deviceId) => ({ kind: "videoinput", deviceId })),
];
const media = callMedia as NonNullable<typeof callMedia>;
const askedVideo = () => devices.getUserMedia.mock.lastCall?.[0].video;

beforeEach(() => {
  devices.getUserMedia.mockReset().mockResolvedValue(stream(track("video")));
  devices.enumerateDevices.mockReset().mockResolvedValue(cameras("k1", "k2", "k3"));
});

describe("open", () => {
  test("video: mikrofon dan kamera diminta sekaligus", async () => {
    devices.getUserMedia.mockResolvedValue(stream(track("audio"), track("video")));
    expect(await media.open("video")).toHaveLength(2);
    expect(devices.getUserMedia).toHaveBeenCalledOnce();
  });

  test("video dengan kamera gagal: tetap jalan dengan suara saja", async () => {
    const sound = track("audio");
    devices.getUserMedia.mockRejectedValueOnce(denied()).mockResolvedValue(stream(sound));
    expect(await media.open("video")).toEqual([sound]);
    expect(devices.getUserMedia.mock.lastCall?.[0]).toEqual({ audio: true });
  });

  test.each([
    [denied(), "Izin mikrofon ditolak."],
    [new Error("rusak"), "Mikrofonnya tidak bisa dipakai."],
  ])("mikrofon gagal: %s", async (error, text) => {
    devices.getUserMedia.mockRejectedValue(error);
    const failure = await media.open("voice").catch((caught) => caught);
    expect(failure).toBeInstanceOf(ShownError);
    expect(failure.message).toContain(text);
  });
});

describe("openCamera", () => {
  test("pertama kali: kamera depan", async () => {
    await media.openCamera();
    expect(askedVideo()).toMatchObject({ facingMode: "user" });
  });

  test.each([
    ["user", "environment"],
    ["environment", "user"],
  ])("facingMode %s → %s, yang lama dihentikan lebih dulu", async (facingMode, next) => {
    const current = track("video", { facingMode });
    devices.getUserMedia.mockImplementation(async () => {
      expect(current.stop).toHaveBeenCalled();
      return stream(track("video"));
    });
    await media.openCamera(current);
    expect(askedVideo()).toMatchObject({ facingMode: next });
  });

  test.each([
    ["k1", "k2"],
    ["k2", "k3"],
    ["k3", "k1"],
  ])("tanpa facingMode, bergiliran: %s → %s", async (deviceId, next) => {
    const current = track("video", { deviceId });
    await media.openCamera(current);
    expect(current.stop).toHaveBeenCalled();
    expect(askedVideo()).toMatchObject({ deviceId: { exact: next } });
  });

  test.each([
    [denied(), "Izin kamera ditolak."],
    [new Error("rusak"), "Kameranya tidak bisa dipakai."],
  ])("gagal: %s", async (error, text) => {
    devices.getUserMedia.mockRejectedValue(error);
    await expect(media.openCamera()).rejects.toThrow(text);
  });
});

test("hasOtherCamera: hanya kalau kameranya lebih dari satu", async () => {
  expect(await hasOtherCamera()).toBe(true);
  devices.enumerateDevices.mockResolvedValue(cameras("k1"));
  expect(await hasOtherCamera()).toBe(false);
});
