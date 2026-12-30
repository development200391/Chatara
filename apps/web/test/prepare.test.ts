// Hanya bagian yang tidak butuh canvas atau MediaRecorder.
import { ShownError } from "@chatara/client-core";
import { FILE_MAX } from "@chatara/shared";
import { describe, expect, test } from "vitest";
import { prepareDocument, prepareMedia } from "../src/prepare.ts";

/** File palsu, supaya tidak perlu membuat isi ratusan MB. */
const fake = (name: string, size: number, type = "") => ({ name, size, type }) as File;

describe("prepareDocument", () => {
  test("isinya apa adanya, namanya dibersihkan", () => {
    const file = new File(["isi"], "../rahasia/a\u202Eb.pdf", { type: "application/pdf" });
    const { attachment, blob } = prepareDocument(file);
    expect(blob).toBe(file);
    expect(attachment).toMatchObject({ kind: "file", size: 3, name: "_rahasia_ab.pdf" });
    expect(attachment).not.toHaveProperty("mime");
  });

  test("tepat 100 MB diterima", () => {
    expect(prepareDocument(fake("a.zip", FILE_MAX)).attachment.size).toBe(FILE_MAX);
  });

  test.each([
    [0, "a.zip kosong."],
    [FILE_MAX + 1, "a.zip lebih dari 100 MB."],
  ])("ukuran %i ditolak dengan pesan yang bisa ditampilkan", (size, message) => {
    const prepare = () => prepareDocument(fake("a.zip", size));
    expect(prepare).toThrow(ShownError);
    expect(prepare).toThrow(message);
  });
});

test.each([
  [0, "a.mp4 kosong."],
  [FILE_MAX + 1, "a.mp4 lebih dari 100 MB."],
])("prepareMedia: video berukuran %i ditolak sebelum dibuka", async (size, message) => {
  await expect(prepareMedia(fake("a.mp4", size, "video/mp4"))).rejects.toThrow(message);
});
