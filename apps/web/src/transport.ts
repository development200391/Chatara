import { ApiFailure, type FileTransport } from "@chatara/client-core";
import type { OpenedCrypto } from "./crypto.ts";
import type { WebStore } from "./store.ts";

type Options = Parameters<FileTransport["upload"]>[2];

/** Dengan XMLHttpRequest, karena `fetch` tidak memberi tahu kemajuan unggahan. */
function request(method: "GET" | "PUT", url: string, body: Blob | null, options: Options) {
  return new Promise<Blob>((resolve, reject) => {
    const { signal, onProgress } = options;
    const xhr = new XMLHttpRequest();
    const fail = () => reject(new Error(`Transfer file gagal: ${xhr.status || "terputus"}`));
    if (signal.aborted) return fail();
    const showProgress = ({ loaded, total }: ProgressEvent) => {
      if (total > 0) onProgress(loaded / total);
    };

    xhr.open(method, url);
    xhr.responseType = "blob";
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.response) : fail());
    xhr.onerror = fail;
    xhr.onabort = fail;
    if (body) xhr.upload.onprogress = showProgress;
    else xhr.onprogress = showProgress;
    signal.addEventListener("abort", () => xhr.abort());
    xhr.send(body);
  });
}

export const createTransport = (
  { files, photos }: Pick<WebStore, "files" | "photos">,
  { sealFile, openFile }: OpenedCrypto["files"],
): FileTransport => ({
  async upload({ id, secret }, url, options) {
    const blob = await (secret ? files : photos).get(id);
    if (!blob) throw new ApiFailure("not_found", "File ini sudah tidak ada di browser.");
    const { sealed, digest } = secret
      ? await sealFile(blob, secret.key)
      : { sealed: blob, digest: "" };
    if (url !== null) await request("PUT", url, sealed, options);
    return digest;
  },
  async download({ id, secret }, url, options) {
    const received = await request("GET", url, null, options);
    if (secret) await files.save(id, await openFile(received, secret));
    else await photos.save(id, received);
  },
  remove: files.remove,
  removePhoto: photos.remove,
});
