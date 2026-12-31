import { ApiFailure, type FileTransport } from "@chatara/client-core";
import type { FileCrypto } from "@chatara/crypto";
import { Directory, File, Paths } from "expo-file-system";

/** Tempat modul Expo dan aplikasi ini menaruh salinan sementara. */
const temporary = ["ImagePicker", "ImageManipulator", "Audio", "dikirim", "dibuka", "dikunci"];

/** Alamat yang dimengerti pustaka enkripsinya. */
const pathOf = ({ uri }: File) => decodeURIComponent(uri.replace("file://", ""));

const folderOf = (userId: string) => new Directory(Paths.document, "files", userId);

/** Foto dan file yang sudah ada di HP ini, disimpan dengan ID-nya sebagai nama. */
export interface LocalFiles extends FileTransport {
  /** `undefined` kalau belum diunduh. */
  find(id: string): File | undefined;
  /** Memindahkan file hasil olahan ke tempat penyimpanan ini. */
  adopt(id: string, uri: string): Promise<void>;
}

export function openFiles(userId: string, crypto: FileCrypto): LocalFiles {
  const folder = folderOf(userId);
  folder.create({ intermediates: true, idempotent: true });
  const sealedFolder = new Directory(Paths.cache, "dikunci");
  sealedFolder.create({ intermediates: true, idempotent: true });
  const fileOf = (id: string) => new File(folder, id);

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
    find(id) {
      const file = fileOf(id);
      return file.exists ? file : undefined;
    },

    adopt: (id, uri) => new File(uri).move(fileOf(id)),

    async upload({ id, secret }, url, options) {
      const file = fileOf(id);
      if (!file.exists) throw new ApiFailure("not_found", "File ini sudah tidak ada di HP.");
      if (!secret) {
        if (url !== null) await send(file, url, options);
        return "";
      }
      const sealed = new File(sealedFolder, id);
      try {
        const paths = { source: pathOf(file), target: pathOf(sealed) };
        const { digest } = await crypto("sealFile", { ...paths, key: secret.key });
        options.signal.throwIfAborted();
        if (url !== null) await send(sealed, url, options);
        return digest;
      } finally {
        if (sealed.exists) sealed.delete();
      }
    },

    async download({ id, secret }, url, { signal, onProgress }) {
      // Baru diberi nama aslinya setelah utuh, supaya unduhan yang terputus tidak terpakai.
      const partial = new File(folder, `${id}.unduhan`);
      if (partial.exists) partial.delete();
      await File.downloadFileAsync(url, partial, {
        signal,
        onProgress: ({ bytesWritten, totalBytes }) => {
          if (totalBytes > 0) onProgress(bytesWritten / totalBytes);
        },
      });
      if (!secret) return partial.move(fileOf(id), { overwrite: true });
      const opened = new File(folder, `${id}.terbuka`);
      try {
        const paths = { source: pathOf(partial), target: pathOf(opened) };
        await crypto("openFile", { ...paths, ...secret });
      } finally {
        partial.delete();
      }
      await opened.move(fileOf(id), { overwrite: true });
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
