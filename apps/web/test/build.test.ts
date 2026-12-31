import { afterEach, describe, expect, test, vi } from "vitest";
import { serviceWorker } from "../serviceWorker.ts";
import config from "../vite.config.ts";

afterEach(() => vi.unstubAllEnvs());

describe("halaman hukum", () => {
  function fill(html: string) {
    const { plugins = [] } = config({ mode: "test", command: "build" });
    const plugin = plugins
      .flat()
      .find((each) => each && "name" in each && each.name === "chatara:legal");
    const { handler } = (
      plugin as unknown as {
        transformIndexHtml: { handler: (html: string) => string };
      }
    ).transformIndexHtml;
    return handler(html);
  }

  test("diisi dari env, di setiap tempatnya", () => {
    vi.stubEnv("VITE_OPERATOR", "PT Contoh");
    expect(fill("%VITE_OPERATOR% dan %VITE_OPERATOR%")).toBe("PT Contoh dan PT Contoh");
  });

  test.each(["OPERATOR", "CONTACT", "LEGAL_DATE", "SERVER_COUNTRY", "SMS_SERVICE"])(
    "%s yang kosong terlihat belum diisi",
    (name) => {
      vi.stubEnv(`VITE_${name}`, "");
      expect(fill(`<p>%VITE_${name}%</p>`)).toBe("<p>[belum diisi]</p>");
    },
  );
});

test("precache: halaman di luar chat tidak ikut", () => {
  const chunk = { type: "chunk", code: "const files = __FILES__;" };
  const page = { type: "asset", source: "<html></html>" };
  const bundle = {
    "sw.js": chunk,
    "index.html": page,
    "unduh.html": page,
    "privasi.html": page,
    "syarat.html": page,
    "assets/index.js": page,
  };
  const { handler } = serviceWorker().generateBundle as unknown as {
    handler: (options: object, bundle: object) => void;
  };
  handler({}, bundle);
  expect(chunk.code).toBe('const files = ["/","/assets/index.js"];');
});
