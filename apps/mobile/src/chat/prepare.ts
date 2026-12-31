import {
  AVATAR_SIDE,
  BATCH_MAX,
  cleanFileName,
  createId,
  findMetadata,
  type NewAttachment,
  PHOTO_SIDE,
  PREVIEW_SIDE,
  ShownError,
  type Video,
} from "@chatara/client-core";
import { FILE_MAX } from "@chatara/shared";
import { Directory, File, FileMode, Paths } from "expo-file-system";
import { ImageManipulator, type ImageRef, SaveFormat } from "expo-image-manipulator";
import { type ImagePickerAsset, launchImageLibraryAsync } from "expo-image-picker";
import { createVideoPlayer } from "expo-video";

export interface Prepared {
  attachment: NewAttachment;
  /** Hasil olahannya, di folder sementara. */
  uri: string;
}

/** GIF yang lebih besar dari ini dikirim sebagai gambar diam. */
const GIF_MAX = 8 * 1024 * 1024;

const videoTypes: Record<string, Video["mime"]> = {
  "video/mp4": "video/mp4",
  "video/quicktime": "video/quicktime",
  "video/webm": "video/webm",
};

/** Membuka pemilih foto dan video milik Android, yang tidak butuh izin. */
export async function pickMedia(limit = BATCH_MAX): Promise<ImagePickerAsset[]> {
  const result = await launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: limit > 1,
    orderedSelection: true,
    selectionLimit: limit,
  });
  return result.canceled ? [] : result.assets;
}

export async function pickDocuments(): Promise<File[]> {
  const { result } = await File.pickFileAsync({ multipleFiles: true });
  return result ?? [];
}

const shrink = (uri: string, side: number) =>
  ImageManipulator.manipulate(uri, { maxWidth: side, maxHeight: side }).renderAsync();

async function toPreview(image: ImageRef) {
  const { base64, uri } = await image.saveAsync({ base64: true, compress: 0.5 });
  new File(uri).delete();
  if (!base64) throw new Error("Gambar kecilnya tidak jadi");
  return base64;
}

/** Mengecilkan foto sebelum dikirim. Lokasi dan data kamera di dalamnya ikut hilang. */
async function preparePhoto({ uri, mimeType }: ImagePickerAsset): Promise<Prepared> {
  const preview = await toPreview(await shrink(uri, PREVIEW_SIDE));
  const base = { kind: "image", id: createId(), preview } as const;

  const original = new File(uri);
  const { size } = original;
  if (mimeType === "image/gif" && size <= GIF_MAX) {
    const { width, height } = await ImageManipulator.manipulate(uri).renderAsync();
    return { attachment: { ...base, size, mime: mimeType, width, height }, uri };
  }

  // PNG bisa punya bagian transparan, dan di JPEG bagian itu jadi hitam.
  const [format, mime] =
    mimeType === "image/png"
      ? ([SaveFormat.WEBP, "image/webp"] as const)
      : ([SaveFormat.JPEG, "image/jpeg"] as const);
  const image = await shrink(uri, PHOTO_SIDE);
  const { width, height, uri: saved } = await image.saveAsync({ compress: 0.8, format });
  // Salinan dari pemilih foto, bukan foto di galeri.
  original.delete();
  return {
    attachment: { ...base, size: new File(saved).size, mime, width, height },
    uri: saved,
  };
}

/** Memilih foto profil atau foto grup, yang dipotong persegi di layar potong bawaan. */
export async function pickAvatar() {
  const { assets } = await launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
  });
  const uri = assets?.[0]?.uri;
  if (!uri) return undefined;
  try {
    const image = await shrink(uri, AVATAR_SIDE);
    const saved = await image.saveAsync({ compress: 0.8, format: SaveFormat.WEBP });
    new File(uri).delete();
    return { id: createId(), size: new File(saved.uri).size, uri: saved.uri };
  } catch {
    throw new ShownError("Foto ini tidak bisa dibuka. Pilih foto lain.");
  }
}

/** Isi videonya tidak diubah, hanya lokasi dan data kameranya yang dibuang. */
async function removeMetadata(file: File) {
  const handle = file.open(FileMode.ReadWrite);
  try {
    const read = (offset: number, length: number) => {
      handle.offset = offset;
      return handle.readBytes(length);
    };
    for (const { offset, bytes } of await findMetadata(read, file.size)) {
      handle.offset = offset;
      await handle.writeBytes(bytes);
    }
  } finally {
    handle.close();
  }
}

async function prepareVideo(asset: ImagePickerAsset, mime: Video["mime"]): Promise<Prepared> {
  const { uri, width, height } = asset;
  const duration = (asset.duration ?? 0) / 1000;
  const player = createVideoPlayer(uri);
  try {
    // Sekitar detik pertama, karena awalnya sering gelap.
    const [frame] = await player.generateThumbnailsAsync(Math.min(1, duration / 2), {
      maxWidth: PREVIEW_SIDE,
      maxHeight: PREVIEW_SIDE,
    });
    if (!frame) throw new Error("Gambar kecilnya tidak jadi");
    const preview = await toPreview(await ImageManipulator.manipulate(frame).renderAsync());
    const file = new File(uri);
    if (mime !== "video/webm") await removeMetadata(file);
    const { size } = file;
    return {
      attachment: { kind: "video", id: createId(), size, mime, width, height, duration, preview },
      uri,
    };
  } finally {
    player.release();
  }
}

/** Gagal dengan pesan yang bisa ditampilkan ke pengguna. */
export async function prepareMedia(asset: ImagePickerAsset): Promise<Prepared> {
  const isVideo = asset.type === "video";
  const mime = videoTypes[asset.mimeType ?? ""];
  if (isVideo) requireSize("video", new File(asset.uri).size);
  try {
    if (!isVideo) return await preparePhoto(asset);
    if (mime) return await prepareVideo(asset, mime);
  } catch {
    // Pesannya sama dengan jenis yang tidak dikenal.
  }
  const what = isVideo ? "video" : "foto";
  throw new ShownError(`Ada ${what} yang tidak bisa dibuka. Coba kirim sebagai file.`);
}

export async function prepareDocument(picked: File): Promise<Prepared> {
  const { size } = picked;
  requireSize("file", size);
  const id = createId();
  // Aplikasi asalnya bisa mencabut izin baca kapan saja, jadi disalin sekarang. Nama aslinya
  // juga baru diketahui dari hasil salinannya, karena `picked.name` hanya potongan alamatnya.
  const folder = new Directory(Paths.cache, "dikirim", id);
  folder.create({ intermediates: true });
  await picked.copy(folder);
  const [copy] = folder.list();
  if (!copy) throw new ShownError("Ada file yang tidak bisa dibuka.");
  const name = cleanFileName(copy.name);
  return { attachment: { kind: "file", id, size, name }, uri: copy.uri };
}

function requireSize(what: string, size: number) {
  if (size === 0) throw new ShownError(`Ada ${what} yang kosong.`);
  if (size > FILE_MAX) throw new ShownError(`Ada ${what} yang lebih dari 100 MB.`);
}
