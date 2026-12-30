import { ApiFailure, type FileTransport } from "@chatara/client-core";
import type { StoredFiles } from "./store.ts";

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

export const createTransport = (files: StoredFiles): FileTransport => ({
  async upload(id, url, options) {
    const blob = await files.get(id);
    if (!blob) throw new ApiFailure("not_found", "File ini sudah tidak ada di browser.");
    await request("PUT", url, blob, options);
  },
  async download(id, url, options) {
    await files.save(id, await request("GET", url, null, options));
  },
  remove: (id) => files.remove(id),
});
