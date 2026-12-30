import { ApiFailure, type FileTransport } from "@chatara/client-core";
import { Directory, File, Paths } from "expo-file-system";

/** Tempat modul Expo dan aplikasi ini menaruh salinan sementara. */
const temporary = ["ImagePicker", "ImageManipulator", "Audio", "dikirim", "dibuka"];

const folderOf = (userId: string) => new Directory(Paths.document, "files", userId);

/** Foto dan file yang sudah ada di HP ini, disimpan dengan ID-nya sebagai nama. */
export interface LocalFiles extends FileTransport {
  /** `undefined` kalau belum diunduh. */
  find(id: string): File | undefined;
  /** Memindahkan file hasil olahan ke tempat penyimpanan ini. */
  adopt(id: string, uri: string): Promise<void>;
}

export function openFiles(userId: string): LocalFiles {
  const folder = folderOf(userId);
  folder.create({ intermediates: true, idempotent: true });
  const fileOf = (id: string) => new File(folder, id);

  return {
    find(id) {
      const file = fileOf(id);
      return file.exists ? file : undefined;
    },

    adopt: (id, uri) => new File(uri).move(fileOf(id)),

    async upload(id, url, { signal, onProgress }) {
      const file = fileOf(id);
      if (!file.exists) throw new ApiFailure("not_found", "File ini sudah tidak ada di HP.");
      const { status } = await file.upload(url, {
        httpMethod: "PUT",
        signal,
        onProgress: ({ bytesSent, totalBytes }) => onProgress(bytesSent / totalBytes),
      });
      if (status < 200 || status >= 300) throw new Error(`Unggahan ditolak: ${status}`);
    },

    async download(id, url, { signal, onProgress }) {
      // Baru diberi nama aslinya setelah utuh, supaya unduhan yang terputus tidak terpakai.
      const partial = new File(folder, `${id}.unduhan`);
      if (partial.exists) partial.delete();
      await File.downloadFileAsync(url, partial, {
        signal,
        onProgress: ({ bytesWritten, totalBytes }) => {
          if (totalBytes > 0) onProgress(bytesWritten / totalBytes);
        },
      });
      await partial.move(fileOf(id), { overwrite: true });
    },

    async remove(id) {
      const file = fileOf(id);
      if (file.exists) file.delete();
    },
  };
}

/** Dipanggil saat keluar, supaya foto dan file tidak tertinggal di HP. */
export function deleteFiles(userId: string) {
  const folders = temporary.map((name) => new Directory(Paths.cache, name));
  for (const folder of [folderOf(userId), ...folders]) {
    if (folder.exists) folder.delete();
  }
}
