import { describe, expect, test } from "vitest";
import { findMetadata } from "../src/mp4.ts";

type Bytes = Uint8Array<ArrayBuffer>;

const text = (value: string): Bytes => new TextEncoder().encode(value);
const join = (...parts: Bytes[]): Bytes => {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
};
const uint32 = (value: number) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
};
const header = (length: number, type: string) => join(uint32(length), text(type));
const box = (type: string, ...content: Bytes[]) => {
  const body = join(...content);
  return join(header(8 + body.length, type), body);
};
/** Kotak dengan panjang 64-bit. */
const wide = (type: string, ...content: Bytes[]) => {
  const body = join(...content);
  return join(header(1, type), uint32(0), uint32(16 + body.length), body);
};

async function strip(file: Bytes) {
  let reads = 0;
  const patches = await findMetadata(async (offset, length) => {
    // Batas, supaya putaran tanpa akhir gagal dan bukan macet.
    if (++reads > 1000) throw new Error("terlalu banyak membaca");
    return file.subarray(offset, offset + length);
  }, file.length);
  const result = file.slice();
  for (const { offset, bytes } of patches) result.set(bytes, offset);
  return { patches, result };
}

/** Kotak metadata sesudah dibuang: jenisnya "free" dan isinya nol. */
const blank = (length: number) => box("free", new Uint8Array(length));
const gps = text("+06.2000+106.8166/");

describe("findMetadata", () => {
  test("udta, meta, dan uuid dibuang dari tingkat teratas, moov, dan trak", async () => {
    const build = (hide: (type: string) => Bytes) =>
      join(
        box("ftyp", text("isom")),
        hide("udta"),
        box(
          "moov",
          box("mvhd", text("waktu")),
          hide("udta"),
          hide("meta"),
          hide("uuid"),
          box("trak", box("tkhd", text("jalur")), hide("udta"), hide("meta"), hide("uuid")),
          box("trak", box("mdia", text("suara")), hide("udta")),
        ),
        hide("meta"),
        box("mdat", text("gambar bergerak")),
        hide("uuid"),
      );
    const file = build((type) => box(type, gps));
    const { result } = await strip(file);
    expect(result).toHaveLength(file.length);
    expect(result).toEqual(build(() => blank(gps.length)));
    expect(new TextDecoder().decode(result)).not.toContain("106.8166");
  });

  test("kotak berukuran 64-bit, juga sebagai wadah", async () => {
    const mdat = wide("mdat", text("isi"));
    const file = join(mdat, wide("moov", wide("udta", gps), box("mvhd", gps)));
    const { result } = await strip(file);
    const free = wide("free", new Uint8Array(gps.length));
    expect(result).toEqual(join(mdat, wide("moov", free, box("mvhd", gps))));
  });

  const moov = box("moov", box("mvhd", text("waktu")));

  test("panjang 0 berarti sampai akhir", async () => {
    const { result } = await strip(join(moov, header(0, "udta"), gps));
    expect(result).toEqual(join(moov, header(0, "free"), new Uint8Array(gps.length)));
  });

  test("tanpa metadata: tidak ada yang diubah", async () => {
    const file = join(box("ftyp", text("isom")), box("moov", box("mvhd", gps)), box("mdat", gps));
    expect((await strip(file)).patches).toEqual([]);
  });

  const unreadable: [string, Bytes][] = [
    ["panjang lebih kecil dari kepalanya", join(header(4, "udta"), gps)],
    ["lebih panjang dari filenya", join(header(1000, "udta"), gps)],
    ["64-bit terpotong", join(header(1, "udta"), uint32(0))],
    ["64-bit terlalu kecil", join(header(1, "udta"), uint32(0), uint32(8), gps)],
    ["64-bit terlalu besar", join(header(1, "udta"), uint32(0xffffffff), uint32(0xffffffff))],
  ];

  test.each<[string, Bytes]>([
    ["kosong", new Uint8Array()],
    ["terlalu pendek", text("abc")],
    ["teks biasa", text("ini bukan video sama sekali, hanya teks")],
    ["tanpa moov", join(box("ftyp", text("isom")), box("udta", gps), box("mdat", gps))],
    ...unreadable,
  ])("%s: ditolak", async (_name, file) => {
    await expect(strip(file)).rejects.toThrow("tidak dikenali");
  });

  test.each(unreadable)("%s, sebelum moov: ditolak", async (_name, bad) => {
    await expect(strip(join(bad, moov))).rejects.toThrow("tidak dikenali");
  });

  test.each(["moov", "trak"])("kotak rusak di dalam %s: ditolak", async (type) => {
    const bad = join(header(1000, "udta"), gps);
    const inside = type === "moov" ? box("moov", bad) : box("moov", box("trak", bad));
    await expect(strip(inside)).rejects.toThrow("tidak dikenali");
    // Juga kalau sudah ada moov yang utuh sebelumnya.
    await expect(strip(join(moov, inside))).rejects.toThrow("tidak dikenali");
  });

  test("rusak di tingkat teratas sesudah moov: yang sudah ditemukan tetap dibuang", async () => {
    const tail = header(1000, "mdat");
    const { result } = await strip(join(box("udta", gps), moov, tail));
    expect(result).toEqual(join(blank(gps.length), moov, tail));
  });
});
