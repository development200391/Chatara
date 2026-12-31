import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadCrypto, type WebCrypto } from "@chatara/crypto/web";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { StoredFiles } from "../src/store.ts";
import { createTransport } from "../src/transport.ts";

/** Meniru bagian XMLHttpRequest yang dipakai. Menjawab berhasil, kecuali `silent` atau dibatalkan. */
class FakeRequest {
  static sent: string[] = [];
  static bodies: (Blob | null)[] = [];
  /** Yang diberikan saat mengunduh. */
  static download = new Blob(["isi"]);
  static silent = false;
  upload: { onprogress?: unknown } = {};
  responseType = "";
  response = FakeRequest.download;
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
  send(body: Blob | null) {
    FakeRequest.sent.push(this.url);
    FakeRequest.bodies.push(body);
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

/** Tempat simpan di memori, dengan isi awal. */
function folder(initial: Record<string, Blob> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    get: vi.fn(async (id: string) => items.get(id)),
    save: vi.fn(async (id: string, blob: Blob) => {
      items.set(id, blob);
    }),
    remove: vi.fn(async (id: string) => {
      items.delete(id);
    }),
  } satisfies StoredFiles & { items: Map<string, Blob> };
}

const stores = () => ({
  files: folder({ f1: new Blob(["isi"]) }),
  photos: folder({ f1: new Blob(["isi"]) }),
});

let library: WebCrypto;
beforeAll(async () => {
  const wasm = new URL("../../../packages/crypto/lib/crypto.wasm", import.meta.url);
  library = await loadCrypto(readFileSync(wasm));
});

const key = randomBytes(32).toString("base64").replace(/=+$/, "");
const file = { id: "f1", size: 3, secret: { key, digest: "" } };
const options = () => ({ signal: new AbortController().signal, onProgress: () => {} });
const textOf = (blob: Blob | null | undefined) => blob?.text();

describe("transport web", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeRequest.sent = [];
    FakeRequest.bodies = [];
    FakeRequest.download = new Blob(["isi"]);
    FakeRequest.silent = false;
  });

  test.each(["upload", "download"] as const)("%s: dibatalkan di tengah jalan", async (name) => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    FakeRequest.silent = true;
    const controller = new AbortController();
    const options = { signal: controller.signal, onProgress: () => {} };
    const done = createTransport(stores(), library)[name](file, "/alamat", options);
    const failed = expect(done).rejects.toThrow("Transfer file gagal");
    await vi.waitFor(() => expect(FakeRequest.sent).toHaveLength(1));
    controller.abort();
    await failed;
  });

  // Terjadi kalau dibatalkan saat alamatnya masih diminta ke server.
  test.each(["upload", "download"] as const)("%s: sudah dibatalkan sebelum mulai", async (name) => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const options = { signal: AbortSignal.abort(), onProgress: () => {} };
    const done = createTransport(stores(), library)[name](file, "/alamat", options);
    await expect(done).rejects.toThrow("Transfer file gagal");
  });

  const original = "isi rahasia yang tidak boleh terbaca server";
  const stored = (text: string) => {
    const blob = new Blob([text], { type: "application/pdf" });
    return { files: folder({ f1: blob }), photos: folder({ f1: blob }) };
  };

  test("yang diunggah terkunci, tanpa MIME, dan digest-nya cocok", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const transport = createTransport(stored(original), library);
    const digest = await transport.upload(file, "/alamat", options());
    const sent = FakeRequest.bodies[0] as Blob;
    expect(sent.type).toBe("");
    expect(await sent.text()).not.toContain("rahasia");
    expect(await textOf(await library.openFile(sent, { key, digest }))).toBe(original);

    // Tanpa alamat tidak ada yang dikirim, dan digest-nya sama.
    expect(await transport.upload(file, null, options())).toBe(digest);
    expect(FakeRequest.sent).toHaveLength(1);
  });

  test("tanpa secret: diunggah apa adanya, digest kosong", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const transport = createTransport(stored(original), library);
    expect(await transport.upload({ id: "f1", size: 3 }, "/alamat", options())).toBe("");
    expect(FakeRequest.bodies[0]?.type).toBe("application/pdf");
    expect(await textOf(FakeRequest.bodies[0])).toBe(original);
  });

  test("unduhan dibuka sebelum disimpan", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const { sealed, digest } = await library.sealFile(new Blob([original]), key);
    FakeRequest.download = sealed;
    const { files, photos } = stores();
    const transport = createTransport({ files, photos }, library);
    await transport.download({ ...file, secret: { key, digest } }, "/alamat", options());
    expect(await textOf(files.items.get("f1"))).toBe(original);
    expect(photos.save).not.toHaveBeenCalled();
  });

  test("isi yang diubah server ditolak dan tidak disimpan", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const { sealed, digest } = await library.sealFile(new Blob([original]), key);
    const changed = new Uint8Array(await sealed.arrayBuffer());
    changed[0] = (changed[0] ?? 0) ^ 1;
    FakeRequest.download = new Blob([changed]);
    const { files, photos } = stores();
    const transport = createTransport({ files, photos }, library);
    const done = transport.download({ ...file, secret: { key, digest } }, "/alamat", options());
    await expect(done).rejects.toMatchObject({ code: "undecryptable" });
    expect(files.save).not.toHaveBeenCalled();
    expect(photos.save).not.toHaveBeenCalled();
  });

  test("dengan secret, unggahan hanya membaca files", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const { files, photos } = stores();
    await createTransport({ files, photos }, library).upload(file, "/alamat", options());
    expect(files.get).toHaveBeenCalledWith("f1");
    expect(photos.get).not.toHaveBeenCalled();
  });

  test("tanpa secret, unggahan hanya membaca photos", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const { files, photos } = stores();
    const transport = createTransport({ files, photos }, library);
    await transport.upload({ id: "f1", size: 3 }, "/alamat", options());
    expect(photos.get).toHaveBeenCalledWith("f1");
    expect(files.get).not.toHaveBeenCalled();
  });

  test("foto dengan ID yang sama tidak menimpa file pesan", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    FakeRequest.download = new Blob(["foto"]);
    const { files, photos } = stores();
    const transport = createTransport({ files, photos }, library);
    await transport.download({ id: "f1", size: 4 }, "/alamat", options());
    expect(await textOf(photos.items.get("f1"))).toBe("foto");
    expect(await textOf(files.items.get("f1"))).toBe("isi");
    expect(files.save).not.toHaveBeenCalled();
  });

  test("remove dan removePhoto menghapus di tempatnya masing-masing", async () => {
    const { files, photos } = stores();
    const transport = createTransport({ files, photos }, library);
    await transport.remove("f1");
    expect([files.items.has("f1"), photos.items.has("f1")]).toEqual([false, true]);
    await transport.removePhoto("f1");
    expect(photos.items.has("f1")).toBe(false);
    expect(files.remove).toHaveBeenCalledTimes(1);
  });
});
