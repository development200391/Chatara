import { expect, test } from "vitest";
import { loadEnv } from "../src/env.ts";

const valid = {
  DATABASE_URL: "postgresql://a:b@127.0.0.1:5433/chatara",
  REDIS_URL: "redis://127.0.0.1:6380",
};

test("memakai nilai bawaan untuk HOST dan PORT", () => {
  expect(loadEnv(valid)).toMatchObject({ HOST: "127.0.0.1", PORT: 4000 });
});

test("menyebut nama variabel yang belum diisi", () => {
  expect(() => loadEnv({ REDIS_URL: valid.REDIS_URL })).toThrow(/DATABASE_URL/);
});
