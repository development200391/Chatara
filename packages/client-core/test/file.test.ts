import { describe, expect, test } from "vitest";
import {
  type Attachment,
  cleanFileName,
  createFileSecret,
  fitInside,
  formatDuration,
  formatSize,
  keepsOrder,
  packFile,
  pictureBox,
  previewUrl,
  unpackFile,
} from "../src/file.ts";
import { createId } from "../src/id.ts";

const secret = { key: "A".repeat(43), digest: "b+/9".padEnd(43, "0") };
const base = { id: createId(), size: 1234, secret };
const picture = { ...base, width: 1600, height: 900, preview: "aGFsbw==" };
const photo = { ...picture, kind: "image", mime: "image/webp" } as const;
const video = { ...picture, kind: "video", mime: "video/quicktime", duration: 12.5 } as const;
const voice = { ...base, kind: "voice", mime: "audio/webm", duration: 0 } as const;
const document = { ...base, kind: "file", name: "laporan akhir.pdf" } as const;
const all: Attachment[] = [photo, video, voice, document];

const unpack = (kind: string, file: object) =>
  unpackFile({ id: base.id, kind, payload: JSON.stringify({ file }) });

describe("packFile dan unpackFile", () => {
  test.each(all)("$kind: isinya kembali utuh, tanpa id dan kind di payload", (file) => {
    const payload = packFile(file);
    expect(JSON.parse(payload).file).not.toHaveProperty("kind");
    expect(JSON.parse(payload).file).not.toHaveProperty("id");
    expect(unpackFile({ id: file.id, kind: file.kind, payload })).toEqual(file);
  });

  test("susunan isi foto yang dikirim tetap terbaca", () => {
    const payload = `{"file":{"id":"${base.id}","size":5,"mime":"image/jpeg","width":2,"height":3,"preview":"","secret":{"key":"${secret.key}","digest":""}}}`;
    expect(unpackFile({ id: base.id, kind: "image", payload })).toEqual({
      kind: "image",
      id: base.id,
      size: 5,
      mime: "image/jpeg",
      width: 2,
      height: 3,
      preview: "",
      secret: { key: secret.key, digest: "" },
    });
  });

  test("kind di payload tidak mengalahkan kind pesan", () => {
    expect(unpack("voice", { ...voice, kind: "file", name: "a" })?.kind).toBe("voice");
  });

  test.each([
    ["text", photo],
    ["system", document],
    ["sticker", photo],
    ["video", photo],
    ["image", video],
    ["voice", video],
    ["video", voice],
    ["image", document],
    ["file", photo],
    ["voice", document],
  ])("kind %s tidak cocok dengan isinya: undefined", (kind, file) => {
    const { kind: _, ...content } = file;
    expect(unpack(kind, content)).toBeUndefined();
  });

  test.each(["", "bukan JSON", "null", "{}", '{"file":1}'])(
    "isi rusak %j: undefined",
    (payload) => {
      for (const { kind } of all)
        expect(unpackFile({ id: base.id, kind, payload })).toBeUndefined();
    },
  );

  test.each([
    [photo, { mime: "image/svg+xml" }],
    [photo, { mime: "text/html" }],
    [video, { mime: "text/html" }],
    [video, { mime: "image/svg+xml" }],
    [voice, { mime: "audio/html" }],
    [voice, { mime: "audio/svg+xml" }],
    [voice, { mime: "audio/mpeg" }],
    [document, { size: 0 }],
    [document, { name: 5 }],
    [photo, { width: 0 }],
    [video, { height: 100_001 }],
    [video, { preview: "bukan base64!" }],
    [video, { duration: -1 }],
    [voice, { duration: 86_401 }],
    [voice, { duration: undefined }],
  ])("menolak %o dengan %o", (file, wrong) => {
    expect(unpack(file.kind, { ...file, ...wrong })).toBeUndefined();
  });

  test("ID diambil dari pesannya, walau payload memuat id lain", () => {
    for (const file of all) {
      expect(unpack(file.kind, { ...file, id: createId() })?.id).toBe(base.id);
      expect(unpack(file.kind, { ...file, id: "../../rahasia" })?.id).toBe(base.id);
    }
  });

  test("ID pesan yang bukan UUID: undefined", () => {
    const payload = packFile(photo);
    expect(unpackFile({ id: "../../rahasia", kind: "image", payload })).toBeUndefined();
  });

  test.each([
    ["tidak ada", undefined],
    ["bukan objek", "kunci"],
    ["tanpa key", { digest: "" }],
    ["tanpa digest", { key: secret.key }],
    ["key kosong", { ...secret, key: "" }],
    ["key kependekan", { ...secret, key: "A".repeat(42) }],
    ["key kepanjangan", { ...secret, key: "A".repeat(44) }],
    ["key base64url", { ...secret, key: "-".repeat(43) }],
    ["digest kependekan", { ...secret, digest: "A".repeat(42) }],
    ["digest berpadding", { ...secret, digest: `${"A".repeat(43)}=` }],
  ])("secret %s: undefined", (_name, wrong) => {
    for (const file of all) expect(unpack(file.kind, { ...file, secret: wrong })).toBeUndefined();
  });

  test("createFileSecret: kunci acak 43 huruf, digest masih kosong", () => {
    const [one, two] = [createFileSecret(), createFileSecret()];
    expect(one.key).toMatch(/^[A-Za-z0-9+/]{43}$/);
    expect(one.key).not.toBe(two.key);
    expect(one.digest).toBe("");
  });

  test("nama file dari pengirim dibersihkan", () => {
    expect(unpack("file", { ...document, name: "../a\u202Eb" })).toMatchObject({ name: "_ab" });
  });

  test("gambar kecil menjadi alamat data", () => {
    expect(previewUrl(photo)).toBe("data:image/jpeg;base64,aGFsbw==");
  });

  test("hanya foto dan pesan suara yang menjaga urutan", () => {
    expect(all.filter(keepsOrder)).toEqual([photo, voice]);
  });
});

describe("cleanFileName", () => {
  test.each([
    ["laporan.pdf", "laporan.pdf"],
    ["a/b\\c.txt", "a_b_c.txt"],
    ["../../etc/passwd", "_.._etc_passwd"],
    ['a:b*c?d"e<f>g|h', "a_b_c_d_e_f_g_h"],
    ["  ..nama.txt. . ", "nama.txt"],
    [".env", "env"],
    ["a\u0000b\nc\td\u007f.txt", "abcd.txt"],
    ["foto\u202Egpj.exe", "fotogpj.exe"],
    ["\u200e\u200f\u202a\u202b\u202c\u202d\u2066\u2067\u2068\u2069x", "x"],
    ["cafe\u0301", "caf\u00e9"],
    ["", "file"],
    ["   ", "file"],
    ["..", "file"],
    ["\u202E", "file"],
  ])("%j menjadi %j", (name, clean) => {
    expect(cleanFileName(name)).toBe(clean);
  });

  test("nama sangat panjang: paling banyak 120, akhirannya utuh", () => {
    expect(cleanFileName("a".repeat(120))).toBe("a".repeat(120));
    const long = cleanFileName(`${"a".repeat(500)}.docx`);
    expect(long).toHaveLength(120);
    expect(long.endsWith("a.docx")).toBe(true);
  });

  test("penanda arah huruf Arab (U+061C) dibuang", () => {
    expect(cleanFileName("a\u061Cb.pdf")).toBe("ab.pdf");
  });

  test("memotong nama panjang tidak membelah emoji", () => {
    const long = cleanFileName(`${"😀".repeat(100)}.pdf`);
    // Dihitung per karakter, bukan per unit UTF-16.
    expect([...long].length).toBeLessThanOrEqual(120);
    expect(long.endsWith(".pdf")).toBe(true);
    expect(long.isWellFormed()).toBe(true);
  });
});

test.each([
  [0, "0 B"],
  [1023, "1023 B"],
  [1024, "1 KB"],
  [1536, "2 KB"],
  [1024 ** 2 - 1, "1 MB"],
  [1024 ** 2, "1 MB"],
  [Math.round(8.2 * 1024 ** 2), "8,2 MB"],
  [100 * 1024 ** 2, "100 MB"],
])("formatSize(%i) = %s", (bytes, text) => {
  expect(formatSize(bytes)).toBe(text);
});

test.each([
  [0, "0:00"],
  [5, "0:05"],
  [59.9, "0:59"],
  [65, "1:05"],
  [3600, "1:00:00"],
  [3725, "1:02:05"],
])("formatDuration(%d) = %s", (seconds, text) => {
  expect(formatDuration(seconds)).toBe(text);
});

test.each([
  [4000, 3000, 1600, 1200],
  [3000, 4000, 1200, 1600],
  [800, 600, 800, 600],
  [10_000, 1, 1600, 1],
])("fitInside %i x %i menjadi %i x %i", (width, height, w, h) => {
  expect(fitInside({ width, height }, 1600)).toEqual({ width: w, height: h });
});

test.each([
  [1000, 1000, 280, 280],
  [1600, 900, 280, 158],
  [600, 800, 255, 340],
  [1000, 10_000, 170, 340],
  [10_000, 1000, 280, 140],
  [10, 10, 280, 280],
])("pictureBox %i x %i menjadi %i x %i", (width, height, w, h) => {
  expect(pictureBox({ width, height })).toEqual({ width: w, height: h });
});
