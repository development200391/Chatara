import { AwsClient, AwsV4Signer } from "aws4fetch";
import { DOWNLOAD_URL_SECONDS, type FileStorage, UPLOAD_URL_SECONDS } from "./storage.ts";

export interface S3Options {
  /** Contohnya https://<id akun>.r2.cloudflarestorage.com */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Penyimpanan yang kompatibel S3, contohnya Cloudflare R2, MinIO, atau Amazon S3. */
export function createS3Storage({ endpoint, bucket, ...access }: S3Options): FileStorage {
  const keys = { ...access, service: "s3" };
  const client = new AwsClient({ ...keys, retries: 2 });
  const urlOf = (id: string) => new URL(`${endpoint.replace(/\/+$/, "")}/${bucket}/${id}`);

  async function signUrl(method: string, url: URL, seconds: number, headers = {}) {
    url.searchParams.set("X-Amz-Expires", String(seconds));
    const signer = new AwsV4Signer({
      ...keys,
      method,
      url: url.href,
      headers,
      signQuery: true,
      allHeaders: true,
    });
    return (await signer.sign()).url.href;
  }

  async function send(method: "HEAD" | "DELETE", id: string) {
    const response = await client.fetch(urlOf(id).href, { method });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Penyimpanan file menjawab ${response.status} untuk ${method}`);
    }
    return response;
  }

  return {
    // Ukurannya ikut ditandatangani, jadi penyimpanan menolak file yang lebih besar.
    uploadUrl: (id, size) =>
      signUrl("PUT", urlOf(id), UPLOAD_URL_SECONDS, { "content-length": String(size) }),

    downloadUrl(id) {
      const url = urlOf(id);
      // Tidak pernah dibuka sebagai halaman, karena isinya kiriman orang lain.
      url.searchParams.set("response-content-type", "application/octet-stream");
      url.searchParams.set("response-content-disposition", "attachment");
      return signUrl("GET", url, DOWNLOAD_URL_SECONDS);
    },

    async sizeOf(id) {
      const response = await send("HEAD", id);
      return response.ok ? Number(response.headers.get("content-length")) : undefined;
    },

    async remove(id) {
      await send("DELETE", id);
    },
  };
}
