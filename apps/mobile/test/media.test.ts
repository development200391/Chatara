import { beforeEach, describe, expect, test, vi } from "vitest";
import { callMedia, showPicture } from "../src/calls/media.ts";

// Tiruan kecil react-native-webrtc yang meniru aturan native soal urutan pelepasan.
const native = vi.hoisted(() => {
  /** Urutan pelepasan di sisi native. */
  const log: string[] = [];
  const streams: FakeStream[] = [];
  let count = 0;

  class FakeTrack {
    id = `jalur-${++count}`;
    enabled = true;
    disposed = false;
    kind: "audio" | "video";
    remote: boolean;
    constructor(kind: "audio" | "video", remote = false) {
      this.kind = kind;
      this.remote = remote;
    }
    stop() {}
    release() {
      this.disposed = true;
      log.push(this.id);
    }
    getSettings() {
      return { facingMode: "user" };
    }
  }

  class FakeStream {
    id = `wadah-${++count}`;
    tracks: FakeTrack[];
    constructor(tracks: FakeTrack[]) {
      this.tracks = [...tracks];
      streams.push(this);
    }
    getTracks() {
      return [...this.tracks];
    }
    toURL() {
      return this.id;
    }
    release(releaseTracks = true) {
      if (this.tracks.some((track) => track.disposed)) {
        throw new Error("MediaStreamTrack has been disposed");
      }
      log.push(this.id);
      if (releaseTracks) for (const track of this.tracks) track.release();
    }
  }

  class FakePeer {
    remoteTracks: FakeTrack[] = [];
    close() {
      for (const track of this.remoteTracks) track.release();
    }
  }

  const getUserMedia = vi.fn(async (wanted: { audio?: unknown; video?: unknown }) => {
    const tracks: FakeTrack[] = [];
    if (wanted.audio) tracks.push(new FakeTrack("audio"));
    if (wanted.video) tracks.push(new FakeTrack("video"));
    return new FakeStream(tracks);
  });

  return { log, streams, FakeTrack, FakeStream, FakePeer, getUserMedia };
});

const permissions = vi.hoisted(() => ({
  request: vi.fn(),
  requestMultiple: vi.fn(),
}));

vi.mock("react-native", () => ({
  PermissionsAndroid: {
    PERMISSIONS: { RECORD_AUDIO: "mikrofon", CAMERA: "kamera" },
    RESULTS: { GRANTED: "granted", DENIED: "denied" },
    ...permissions,
  },
}));

vi.mock("react-native-webrtc", () => ({
  MediaStream: native.FakeStream,
  RTCPeerConnection: native.FakePeer,
  mediaDevices: {
    getUserMedia: native.getUserMedia,
    enumerateDevices: async () => [{ kind: "videoinput" }],
  },
}));

function grant(...granted: string[]) {
  permissions.requestMultiple.mockImplementation(async (wanted: string[]) =>
    Object.fromEntries(wanted.map((name) => [name, granted.includes(name) ? "granted" : "denied"])),
  );
}

beforeEach(() => {
  native.log.length = 0;
  native.streams.length = 0;
  native.getUserMedia.mockClear();
  permissions.request.mockResolvedValue("granted");
  grant("mikrofon", "kamera");
});

async function openCamera() {
  const track = await callMedia.openCamera();
  native.log.length = 0;
  return track;
}

/** Sambungan dengan satu gambar lawan bicara. */
function connect() {
  const peer = callMedia.connect({});
  const track = new native.FakeTrack("video", true);
  (peer as unknown as InstanceType<typeof native.FakePeer>).remoteTracks.push(track);
  return { peer, track: track as unknown as MediaStreamTrack };
}

/** Berapa kali wadah dengan alamat ini dilepas. */
const releases = (url: string) => native.log.filter((id) => id === url).length;

test("tiruan: melepas wadah sesudah jalurnya dibuang itu error", () => {
  const track = new native.FakeTrack("video");
  const stream = new native.FakeStream([track]);
  track.release();
  expect(() => stream.release(false)).toThrow("disposed");
});

describe("urutan pelepasan gambar", () => {
  test("kamera dihentikan saat masih tampil", async () => {
    const track = await openCamera();
    const picture = showPicture(track);
    track.stop();
    picture.hide();
    expect(native.log).toEqual([picture.url, track.id]);
  });

  test("sambungan ditutup saat gambar lawan masih tampil", () => {
    const { peer, track } = connect();
    const picture = showPicture(track);
    peer.close();
    picture.hide();
    expect(native.log).toEqual([picture.url, track.id]);
  });

  test("disembunyikan dulu, baru kamera dihentikan", async () => {
    const track = await openCamera();
    const picture = showPicture(track);
    picture.hide();
    track.stop();
    expect(native.log).toEqual([picture.url, track.id]);
  });

  test("menutup sambungan tidak melepas gambar kamera sendiri", async () => {
    const picture = showPicture(await openCamera());
    connect().peer.close();
    expect(releases(picture.url)).toBe(0);
    picture.hide();
    expect(releases(picture.url)).toBe(1);
  });

  test("menghentikan kamera tidak melepas gambar jalur lain", async () => {
    const first = await openCamera();
    const second = await openCamera();
    const own = showPicture(second);
    const remote = showPicture(connect().track);
    first.stop();
    expect(releases(own.url)).toBe(0);
    expect(releases(remote.url)).toBe(0);
    own.hide();
    remote.hide();
  });
});

describe("membuka mikrofon dan kamera", () => {
  test("wadah asal dilepas, jalurnya tetap hidup", async () => {
    const tracks = await callMedia.open("video");
    const [source] = native.streams;
    expect(native.log).toEqual([source?.id]);
    expect(tracks.map(({ kind }) => kind)).toEqual(["audio", "video"]);
    expect(source?.getTracks().map(({ disposed }) => disposed)).toEqual([false, false]);
  });

  test("tanpa izin kamera: hanya suara", async () => {
    grant("mikrofon");
    const tracks = await callMedia.open("video");
    expect(tracks.map(({ kind }) => kind)).toEqual(["audio"]);
    expect(native.getUserMedia.mock.calls).toEqual([[{ audio: true }]]);
  });

  test("tanpa izin mikrofon: pesan izin", async () => {
    grant("kamera");
    await expect(callMedia.open("video")).rejects.toThrow("Izin mikrofon ditolak");
    expect(native.getUserMedia).not.toHaveBeenCalled();
  });
});
