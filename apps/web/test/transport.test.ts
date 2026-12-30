import { afterEach, describe, expect, test, vi } from "vitest";
import type { StoredFiles } from "../src/store.ts";
import { createTransport } from "../src/transport.ts";

/** Meniru bagian XMLHttpRequest yang dipakai. Menjawab berhasil, kecuali `silent` atau dibatalkan. */
class FakeRequest {
  static sent: string[] = [];
  static silent = false;
  upload: { onprogress?: unknown } = {};
  responseType = "";
  response = new Blob(["isi"]);
  status = 0;
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  onprogress?: unknown;
  private url = "";
  private aborted = false;
  open(method: string, url: string) {
    this.url = `${method} ${url}`;
  }
  send() {
    FakeRequest.sent.push(this.url);
    setTimeout(() => {
      if (this.aborted || FakeRequest.silent) return;
      this.status = 200;
      this.onload?.();
    });
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
}

const files: StoredFiles = {
  get: async () => new Blob(["isi"]),
  save: async () => {},
  remove: async () => {},
};

describe("transport web", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeRequest.sent = [];
    FakeRequest.silent = false;
  });

  test.each(["upload", "download"] as const)("%s: dibatalkan di tengah jalan", async (name) => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    FakeRequest.silent = true;
    const controller = new AbortController();
    const options = { signal: controller.signal, onProgress: () => {} };
    const done = createTransport(files)[name]("f1", "/alamat", options);
    const failed = expect(done).rejects.toThrow("Transfer file gagal");
    await vi.waitFor(() => expect(FakeRequest.sent).toHaveLength(1));
    controller.abort();
    await failed;
  });

  // Terjadi kalau dibatalkan saat alamatnya masih diminta ke server.
  test.each(["upload", "download"] as const)("%s: sudah dibatalkan sebelum mulai", async (name) => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const options = { signal: AbortSignal.abort(), onProgress: () => {} };
    await expect(createTransport(files)[name]("f1", "/alamat", options)).rejects.toThrow();
  });
});
