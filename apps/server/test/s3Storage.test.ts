// Tanpa jaringan sungguhan: alamatnya hanya diperiksa, HEAD dan DELETE ke server kecil di sini.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createS3Storage } from "../src/files/s3Storage.ts";

const ID = "01890a5d-ac96-774b-bcce-b302099a8057";
const options = {
  region: "us-east-1",
  bucket: "ember",
  accessKeyId: "kunci-tes",
  secretAccessKey: "rahasia-tes",
};

describe("s3Storage: alamat bertanda tangan", () => {
  const storage = createS3Storage({ ...options, endpoint: "https://s3.contoh.test/" });
  const check = (url: URL, seconds: string) => {
    expect(url.origin + url.pathname).toBe(`https://s3.contoh.test/ember/${ID}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe(seconds);
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get("X-Amz-Credential")).toContain("kunci-tes/");
    expect(url.href).not.toContain("rahasia-tes");
  };

  test("unggah: berlaku 1 jam dan content-length ikut ditandatangani", async () => {
    const url = new URL(await storage.uploadUrl(ID, 1234));
    check(url, "3600");
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toContain("content-length");
  });

  test("unduh: berlaku 5 menit, sebagai lampiran octet-stream", async () => {
    const url = new URL(await storage.downloadUrl(ID));
    check(url, "300");
    expect(url.searchParams.get("response-content-type")).toBe("application/octet-stream");
    expect(url.searchParams.get("response-content-disposition")).toBe("attachment");
  });
});

describe("s3Storage: ukuran dan hapus", () => {
  const requests: string[] = [];
  let status = 200;
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.writeHead(status, status === 200 ? { "content-length": "77" } : {}).end();
  });
  let storage: ReturnType<typeof createS3Storage>;

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    storage = createS3Storage({ ...options, endpoint: `http://127.0.0.1:${port}` });
  });
  beforeEach(() => {
    requests.length = 0;
    status = 200;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  test("sizeOf memakai HEAD; yang tidak ada undefined", async () => {
    expect(await storage.sizeOf(ID)).toBe(77);
    status = 404;
    expect(await storage.sizeOf(ID)).toBeUndefined();
    expect(requests).toEqual(Array(2).fill(`HEAD /ember/${ID}`));
  });

  test("remove memakai DELETE; yang sudah tidak ada dianggap berhasil", async () => {
    await storage.remove(ID);
    status = 404;
    await storage.remove(ID);
    expect(requests).toEqual(Array(2).fill(`DELETE /ember/${ID}`));
  });

  test("jawaban lain jadi kesalahan", async () => {
    status = 403;
    await expect(storage.sizeOf(ID)).rejects.toThrow("403");
    await expect(storage.remove(ID)).rejects.toThrow("403");
  });
});
