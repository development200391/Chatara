import { join, resolve, sep } from "node:path";
import { describe, expect, test } from "vitest";
import {
  answerPolicy,
  contentPolicy,
  fileFor,
  isForServer,
  isOwnPage,
  ORIGIN,
} from "../src/routes.ts";

const FOLDER = resolve("web");

describe("isForServer", () => {
  test.each(["/v1", "/v1/chats", "/health", "/health/ready"])("%s ke server", (path) => {
    expect(isForServer(path)).toBe(true);
  });

  test.each(["/", "/v10", "/healthz", "/assets/v1/a.js"])("%s bukan ke server", (path) => {
    expect(isForServer(path)).toBe(false);
  });
});

describe("fileFor", () => {
  test("halaman utama dan berkas biasa", () => {
    expect(fileFor(FOLDER, "/")).toBe(join(FOLDER, "index.html"));
    expect(fileFor(FOLDER, "/assets/a.js")).toBe(join(FOLDER, "assets", "a.js"));
    expect(fileFor(FOLDER, "/nama%20berkas.png")).toBe(join(FOLDER, "nama berkas.png"));
  });

  test.each([
    "/../rahasia",
    "/%2e%2e/rahasia",
    "/%2E%2E%2F%2E%2E%2Frahasia",
    "/..%5c..%5crahasia",
    "/\\..\\..\\rahasia",
    "../rahasia",
    "%2e%2e/rahasia",
  ])("%s tidak keluar dari folder", (path) => {
    const file = fileFor(FOLDER, path);
    if (file !== undefined) expect(file.startsWith(FOLDER + sep)).toBe(true);
  });

  test("yang menunjuk ke luar folder ditolak", () => {
    expect(fileFor(FOLDER, "../rahasia")).toBeUndefined();
  });

  // Electron menjadikan lemparan ini permintaan yang gagal, jadi tidak ada berkas yang dibaca.
  test("pengodean rusak tidak menghasilkan berkas", () => {
    expect(() => fileFor(FOLDER, "/%zz")).toThrow(URIError);
  });
});

describe("contentPolicy", () => {
  const directives = (url: string) => contentPolicy(url).split("; ");
  const connect = (url: string) =>
    directives(url)
      .find((each) => each.startsWith("connect-src "))
      ?.split(" ");

  test.each([
    ["http://127.0.0.1:4000", "ws://127.0.0.1:4000"],
    ["https://chat.contoh.id", "wss://chat.contoh.id"],
  ])("%s boleh dihubungi, juga lewat %s", (url, socket) => {
    expect(connect(url)).toEqual(expect.arrayContaining([url, socket]));
  });

  test("skrip hanya dari aplikasinya sendiri", () => {
    const all = directives("https://chat.contoh.id");
    expect(all).toContain("default-src 'self'");
    expect(all.filter((each) => each.startsWith("script-src"))).toEqual([
      "script-src 'self' 'wasm-unsafe-eval'",
    ]);
    expect(all.filter((each) => each.includes("unsafe-inline"))).toEqual([
      "style-src 'self' 'unsafe-inline'",
    ]);
    expect(contentPolicy("https://chat.contoh.id")).not.toContain("'unsafe-eval'");
  });
});

describe("isOwnPage", () => {
  test.each(["/", "/#", "/#/chat/abc", "/#/a?b=1#c"])("%s halaman sendiri", (path) => {
    expect(isOwnPage(`${ORIGIN}${path}`)).toBe(true);
  });

  test.each([
    ORIGIN,
    `${ORIGIN}/v1/files/abc`,
    `${ORIGIN}/api/files`,
    `${ORIGIN}/index.html`,
    `${ORIGIN}/?a=1`,
    `${ORIGIN}/?a=1#/chat`,
    `${ORIGIN}.jahat.id/`,
    "app://lain/",
    "https://chatara/",
    "https://jahat.id/#app://chatara/",
  ])("%s bukan halaman sendiri", (url) => {
    expect(isOwnPage(url)).toBe(false);
  });
});

test("jawaban server dilarang memuat apa pun dan dikurung sandbox", () => {
  expect(answerPolicy.split("; ")).toEqual(["default-src 'none'", "sandbox"]);
});
