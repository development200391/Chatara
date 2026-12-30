/** Bagian file yang isinya harus diganti. */
export interface Patch {
  offset: number;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Membaca sebagian isi file. Hasilnya lebih pendek kalau filenya sudah habis. */
type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

const containers = ["moov", "trak"];
const metadata = ["udta", "meta", "uuid"];

const broken = () => new Error("Susunan videonya tidak dikenali");

/**
 * Kamera HP menyimpan lokasi dan merek HP di dalam video MP4 dan MOV. Hasilnya bagian yang perlu
 * ditimpa supaya semua itu hilang. Panjang filenya tetap, jadi videonya tidak perlu dibuat ulang.
 * Gagal kalau susunannya tidak terbaca, karena lokasinya bisa saja masih ada di dalamnya.
 */
export async function findMetadata(read: ReadBytes, size: number): Promise<Patch[]> {
  const patches: Patch[] = [];
  let hasMoov = false;

  // Isi file berupa kotak bersarang: 4 byte panjang, 4 huruf jenis, lalu isinya.
  async function walk(start: number, end: number) {
    let offset = start;
    while (offset + 8 <= end) {
      const header = await read(offset, 16);
      if (header.length < 8) return;
      const view = new DataView(header.buffer, header.byteOffset, header.length);
      const type = String.fromCharCode(...header.subarray(4, 8));
      let length = view.getUint32(0);
      let content = 8;
      if (length === 0) length = end - offset;
      if (length === 1 && header.length === 16) {
        length = Number(view.getBigUint64(8));
        content = 16;
      }
      if (length < content || offset + length > end) {
        // Pemutar video tidak membutuhkan yang ada setelah `moov`, jadi boleh tidak beraturan.
        if (hasMoov && start === 0) return;
        throw broken();
      }

      if (containers.includes(type)) await walk(offset + content, offset + length);
      if (type === "moov") hasMoov = true;
      if (metadata.includes(type)) {
        // Pemutar video melewati kotak berjenis "free".
        patches.push({ offset: offset + 4, bytes: new Uint8Array([102, 114, 101, 101]) });
        patches.push({ offset: offset + content, bytes: new Uint8Array(length - content) });
      }
      offset += length;
    }
  }

  await walk(0, size);
  if (!hasMoov) throw broken();
  return patches;
}
