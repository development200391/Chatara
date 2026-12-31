import {
  AVATAR_SIDE,
  cleanFileName,
  createId,
  findMetadata,
  fitInside,
  type NewAttachment,
  PHOTO_SIDE,
  PREVIEW_SIDE,
  ShownError,
  type Video,
} from "@chatara/client-core";
import { FILE_MAX } from "@chatara/shared";

export interface Prepared {
  attachment: NewAttachment;
  blob: Blob;
}

/** GIF yang lebih besar dari ini dikirim sebagai gambar diam. */
const GIF_MAX = 8 * 1024 * 1024;
const VIDEO_TIMEOUT_MS = 15_000;

const videoTypes: Record<string, Video["mime"]> = {
  "video/mp4": "video/mp4",
  "video/quicktime": "video/quicktime",
  "video/webm": "video/webm",
};

export const isMedia = ({ type }: Blob) => type.startsWith("image/") || type.startsWith("video/");

/** Digambar ulang sebagai JPEG. Lokasi dan data kamera di dalam foto ikut hilang. */
async function toJpeg(
  source: CanvasImageSource,
  size: { width: number; height: number },
  quality: number,
) {
  const { width, height } = size;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas tidak tersedia");
  // JPEG tidak punya bagian transparan, dan tanpa ini jadi hitam.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, width, height);
  return canvas.convertToBlob({ type: "image/jpeg", quality });
}

function toBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^.*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

const toPreview = async (source: CanvasImageSource, size: { width: number; height: number }) =>
  toBase64(await toJpeg(source, fitInside(size, PREVIEW_SIDE), 0.5));

/** Mengecilkan foto sebelum dikirim. Gagal kalau browser tidak bisa membukanya. */
async function preparePhoto(file: File): Promise<Prepared> {
  const image = await createImageBitmap(file);
  try {
    const preview = await toPreview(image, image);
    const isAnimated = file.type === "image/gif" && file.size <= GIF_MAX;
    const { width, height } = isAnimated ? image : fitInside(image, PHOTO_SIDE);
    const blob = isAnimated ? file : await toJpeg(image, { width, height }, 0.8);
    const mime = isAnimated ? "image/gif" : "image/jpeg";
    return {
      attachment: { kind: "image", id: createId(), size: blob.size, mime, width, height, preview },
      blob,
    };
  } finally {
    image.close();
  }
}

/** Untuk foto profil dan foto grup: bagian tengah fotonya, dipotong persegi. */
export async function prepareAvatar(file: File): Promise<{ id: string; blob: Blob }> {
  const image = await createImageBitmap(file).catch(() => {
    throw new ShownError(`${file.name} tidak bisa dibuka. Pilih foto lain.`);
  });
  const side = Math.min(image.width, image.height);
  const [x, y] = [Math.floor((image.width - side) / 2), Math.floor((image.height - side) / 2)];
  const square = await createImageBitmap(image, x, y, side, side);
  try {
    return { id: createId(), blob: await toJpeg(square, fitInside(square, AVATAR_SIDE), 0.8) };
  } finally {
    image.close();
    square.close();
  }
}

/** Mengambil satu gambar dari video, sekitar detik pertama karena awalnya sering gelap. */
async function readVideo(file: File) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  const signal = AbortSignal.timeout(VIDEO_TIMEOUT_MS);
  const wait = (event: string) =>
    new Promise((resolve, reject) => {
      video.addEventListener(event, resolve, { once: true });
      const fail = () => reject(new Error("Video tidak bisa dibuka"));
      video.addEventListener("error", fail, { once: true });
      signal.addEventListener("abort", fail, { once: true });
    });
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const loaded = wait("loadeddata");
    video.src = url;
    await loaded;
    // Rekaman dari browser tidak mencatat durasinya.
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const sought = wait("seeked");
    video.currentTime = Math.min(1, duration / 2);
    await sought;
    const size = { width: video.videoWidth, height: video.videoHeight };
    return { ...size, duration, preview: await toPreview(video, size) };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Isi videonya tidak diubah, hanya lokasi dan data kameranya yang dibuang. */
async function removeMetadata(file: File): Promise<Blob> {
  const read = async (offset: number, length: number) =>
    new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  const parts: BlobPart[] = [];
  let end = 0;
  for (const { offset, bytes } of await findMetadata(read, file.size)) {
    parts.push(file.slice(end, offset), bytes);
    end = offset + bytes.length;
  }
  return new Blob([...parts, file.slice(end)], { type: file.type });
}

async function prepareVideo(file: File, mime: Video["mime"]): Promise<Prepared> {
  const details = await readVideo(file);
  const blob = mime === "video/webm" ? file : await removeMetadata(file);
  return {
    attachment: { kind: "video", id: createId(), size: blob.size, mime, ...details },
    blob,
  };
}

/** Gagal dengan pesan yang bisa ditampilkan ke pengguna. */
export async function prepareMedia(file: File): Promise<Prepared> {
  const mime = videoTypes[file.type];
  if (mime) requireSize(file);
  try {
    return await (mime ? prepareVideo(file, mime) : preparePhoto(file));
  } catch {
    throw new ShownError(`${file.name} tidak bisa dibuka. Coba kirim sebagai file.`);
  }
}

export function prepareDocument(file: File): Prepared {
  requireSize(file);
  const name = cleanFileName(file.name);
  return { attachment: { kind: "file", id: createId(), size: file.size, name }, blob: file };
}

function requireSize({ name, size }: File) {
  if (size === 0) throw new ShownError(`${name} kosong.`);
  if (size > FILE_MAX) throw new ShownError(`${name} lebih dari 100 MB.`);
}
