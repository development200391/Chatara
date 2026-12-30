import {
  createId,
  PHOTO_BATCH_MAX,
  PHOTO_SIDE,
  type Photo,
  PREVIEW_SIDE,
} from "@chatara/client-core";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { type ImagePickerAsset, launchImageLibraryAsync } from "expo-image-picker";

export interface PreparedPhoto {
  photo: Photo;
  /** Hasil olahannya, di folder sementara. */
  uri: string;
}

/** GIF yang lebih besar dari ini dikirim sebagai gambar diam. */
const GIF_MAX = 8 * 1024 * 1024;

/** Membuka pemilih foto milik Android, yang tidak butuh izin. */
export async function pickPhotos(limit = PHOTO_BATCH_MAX): Promise<ImagePickerAsset[]> {
  const result = await launchImageLibraryAsync({
    mediaTypes: "images",
    allowsMultipleSelection: limit > 1,
    orderedSelection: true,
    selectionLimit: limit,
  });
  return result.canceled ? [] : result.assets;
}

const shrink = (uri: string, side: number) =>
  ImageManipulator.manipulate(uri, { maxWidth: side, maxHeight: side }).renderAsync();

/** Mengecilkan foto sebelum dikirim. Lokasi dan data kamera di dalamnya ikut hilang. */
export async function preparePhoto({ uri, mimeType }: ImagePickerAsset): Promise<PreparedPhoto> {
  const small = await shrink(uri, PREVIEW_SIDE);
  const { base64: preview } = await small.saveAsync({ base64: true, compress: 0.5 });
  if (!preview) throw new Error("Gambar kecilnya tidak jadi");
  const id = createId();

  const original = new File(uri);
  if (mimeType === "image/gif" && original.size <= GIF_MAX) {
    const { width, height } = await ImageManipulator.manipulate(uri).renderAsync();
    return { photo: { id, size: original.size, mime: mimeType, width, height, preview }, uri };
  }

  // PNG bisa punya bagian transparan, dan di JPEG bagian itu jadi hitam.
  const [format, mime] =
    mimeType === "image/png"
      ? ([SaveFormat.WEBP, "image/webp"] as const)
      : ([SaveFormat.JPEG, "image/jpeg"] as const);
  const image = await shrink(uri, PHOTO_SIDE);
  const { width, height, uri: saved } = await image.saveAsync({ compress: 0.8, format });
  const { size } = new File(saved);
  return { photo: { id, size, mime, width, height, preview }, uri: saved };
}
