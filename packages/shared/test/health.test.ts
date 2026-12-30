import { expect, test } from "vitest";
import { healthSchema } from "../src/index.ts";

const valid = {
  status: "ok",
  version: "0.0.0",
  time: "2026-12-30T04:00:00.000Z",
  services: { database: "ok", redis: "ok" },
};

test("menerima bentuk data yang benar", () => {
  expect(healthSchema.parse(valid)).toEqual(valid);
});

test("menolak status layanan yang tidak dikenal", () => {
  const wrong = { ...valid, services: { database: "mungkin", redis: "ok" } };
  expect(healthSchema.safeParse(wrong).success).toBe(false);
});
