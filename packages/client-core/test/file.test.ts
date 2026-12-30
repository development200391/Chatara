import { describe, expect, test } from "vitest";
import { fitInside, type Photo, packFile, photoBox, previewUrl, unpackPhoto } from "../src/file.ts";
import { createId } from "../src/id.ts";

const photo: Photo = {
  id: createId(),
  size: 1234,
  mime: "image/webp",
  width: 1600,
  height: 900,
  preview: "aGFsbw==",
};

describe("packFile dan unpackPhoto", () => {
  const image = (payload: string) => unpackPhoto({ kind: "image", payload });

  test("isinya kembali utuh", () => {
    expect(image(packFile(photo))).toEqual(photo);
  });

  test("bukan pesan foto: undefined", () => {
    expect(unpackPhoto({ kind: "text", payload: packFile(photo) })).toBeUndefined();
  });

  test.each(["", "bukan JSON", "null", "{}", '{"file":1}'])("isi rusak %j: undefined", (wrong) => {
    expect(image(wrong)).toBeUndefined();
  });

  test.each([
    { mime: "image/svg+xml" },
    { mime: "text/html" },
    { id: "../../rahasia" },
    { size: 0 },
    { size: 1.5 },
    { width: 0 },
    { height: 100_001 },
    { preview: "bukan base64!" },
    { preview: undefined },
  ])("menolak %o", (wrong) => {
    expect(image(JSON.stringify({ file: { ...photo, ...wrong } }))).toBeUndefined();
  });

  test("gambar kecil menjadi alamat data", () => {
    expect(previewUrl(photo)).toBe("data:image/jpeg;base64,aGFsbw==");
  });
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
])("photoBox %i x %i menjadi %i x %i", (width, height, w, h) => {
  expect(photoBox({ width, height })).toEqual({ width: w, height: h });
});
