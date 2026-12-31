import { ApiFailure, type FileTransport } from "@chatara/client-core";
import type { FileCrypto } from "@chatara/crypto";
import { idSchema } from "@chatara/shared";
import { Directory, File, Paths } from "expo-file-system";

/** Tempat modul Expo dan aplikasi ini menaruh salinan sementara. */
const temporary = ["ImagePicker", "ImageManipulator", "Audio", "dikirim", "dibuka", "dikunci"];

/** Alamat yang dimengerti pustaka enkripsinya. */
const pathOf = ({ uri }: File) => decodeURIComponent(uri.replace("file://", ""));

const folderOf = (userId: string) => new Directory(Paths.document, "files", userId);

/**
 * Foto dan file yang sudah ada di HP ini, disimpan dengan ID-nya sebagai nama. Foto profil dan foto
 * grup ada di foldernya sendiri.
 */
export interface LocalFiles extends FileTransport {
  /** `undefined` kalau belum diunduh. */
  find(id: string): File | undefined;
  findPhoto(id: string): File | undefined;
  /** Memindahkan file hasil olahan ke tempat penyimpanan ini, sebelum dikirim. */
  adopt(id: string, uri: string): Promise<void>;
  adoptPhoto(id: string, uri: string): Promise<void>;
}

export function openFiles(userId: string, crypto: FileCrypto): LocalFiles {
  const folder = folderOf(userId);
  folder.create({ intermediates: true, idempotent: true });
  const photoFolder = new Directory(folder, "foto");
  photoFolder.create({ intermediates: true, idempotent: true });
  const sealedFolder = new Directory(Paths.cache, "dikunci");
  sealedFolder.create({ intermediates: true, idempotent: true });
  // ID-nya datang dari luar, jadi dipastikan tidak bisa menunjuk ke luar foldernya.
  const attachmentOf = (id: string, ending = "") => new File(folder, idSchema.parse(id) + ending);
  const photoOf = (id: string, ending = "") => new File(photoFolder, idSchema.parse(id) + ending);
  const discard = (file: File) => {
    if (file.exists) file.delete();
  };
  const existing = (file: File) => (file.exists ? file : undefined);

  async function send(file: File, url: string, options: Parameters<FileTransport["upload"]>[2]) {
    const { signal, onProgress } = options;
    const { status } = await file.upload(url, {
      httpMethod: "PUT",
      signal,
      onProgress: ({ bytesSent, totalBytes }) => onProgress(bytesSent / totalBytes),
    });
    if (status < 200 || status >= 300) throw new Error(`Unggahan ditolak: ${status}`);
  }

  return {
    find: (id) => existing(attachmentOf(id)),
    findPhoto: (id) => existing(photoOf(id)),

    adopt: (id, uri) => new File(uri).move(attachmentOf(id)),
    adoptPhoto: (id, uri) => new File(uri).move(photoOf(id)),

    async upload({ id, secret }, url, options) {
      const file = secret ? attachmentOf(id) : photoOf(id);
      if (!file.exists) throw new ApiFailure("not_found", "File ini sudah tidak ada di HP.");
      if (!secret) {
        if (url !== null) await send(file, url, options);
        return "";
      }
      const sealed = new File(sealedFolder, file.name);
      try {
        const paths = { source: pathOf(file), target: pathOf(sealed) };
        const { digest } = await crypto("sealFile", { ...paths, key: secret.key });
        options.signal.throwIfAborted();
        if (url !== null) await send(sealed, url, options);
        return digest;
      } finally {
        discard(sealed);
      }
    },

    async download({ id, secret }, url, { signal, onProgress }) {
      // Baru diberi nama aslinya setelah utuh, supaya unduhan yang terputus tidak terpakai.
      const partial = (secret ? attachmentOf : photoOf)(id, ".unduhan");
      discard(partial);
      await File.downloadFileAsync(url, partial, {
        signal,
        onProgress: ({ bytesWritten, totalBytes }) => {
          if (totalBytes > 0) onProgress(bytesWritten / totalBytes);
        },
      });
      if (!secret) return partial.move(photoOf(id), { overwrite: true });
      const opened = attachmentOf(id, ".terbuka");
      try {
        const paths = { source: pathOf(partial), target: pathOf(opened) };
        await crypto("openFile", { ...paths, ...secret });
      } finally {
        partial.delete();
      }
      await opened.move(attachmentOf(id), { overwrite: true });
    },

    remove: async (id) => discard(attachmentOf(id)),
    removePhoto: async (id) => discard(photoOf(id)),
  };
}

/** Dipanggil saat keluar, supaya foto dan file tidak tertinggal di HP. */
export function deleteFiles(userId: string) {
  const folders = temporary.map((name) => new Directory(Paths.cache, name));
  for (const folder of [folderOf(userId), ...folders]) {
    if (folder.exists) folder.delete();
  }
}
