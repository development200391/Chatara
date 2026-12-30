import { createId, fitInside, PHOTO_SIDE, type Photo, PREVIEW_SIDE } from "@chatara/client-core";

export interface PreparedPhoto {
  photo: Photo;
  blob: Blob;
}

/** GIF yang lebih besar dari ini dikirim sebagai gambar diam. */
const GIF_MAX = 8 * 1024 * 1024;

/** Digambar ulang sebagai JPEG. Lokasi dan data kamera di dalam foto ikut hilang. */
async function toJpeg(image: ImageBitmap, side: number, quality: number) {
  const { width, height } = fitInside(image, side);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas tidak tersedia");
  // JPEG tidak punya bagian transparan, dan tanpa ini jadi hitam.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return { width, height, blob: await canvas.convertToBlob({ type: "image/jpeg", quality }) };
}

function toBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^.*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Mengecilkan foto sebelum dikirim. Gagal kalau browser tidak bisa membukanya. */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const image = await createImageBitmap(file);
  try {
    const preview = await toBase64((await toJpeg(image, PREVIEW_SIDE, 0.5)).blob);
    const isAnimated = file.type === "image/gif" && file.size <= GIF_MAX;
    const { width, height, blob } = isAnimated
      ? { width: image.width, height: image.height, blob: file }
      : await toJpeg(image, PHOTO_SIDE, 0.8);
    const mime = isAnimated ? "image/gif" : "image/jpeg";
    return { photo: { id: createId(), size: blob.size, mime, width, height, preview }, blob };
  } finally {
    image.close();
  }
}
