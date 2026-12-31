import { createHash } from "node:crypto";
import type { Plugin } from "vite";

const SOURCE = "src/sw.ts";
const FILE = "sw.js";

/** Huruf selain Latin dasar dan halaman di luar chat diambil dari jaringan kalau dibutuhkan. */
const isNeeded = (file: string) =>
  file !== FILE &&
  !/\.map$|plus-jakarta-sans-(?!latin-wght-normal)/.test(file) &&
  (file === "index.html" || !file.endsWith(".html"));

const fill = (code: string, files: string[], version: string) =>
  code
    .replaceAll("__FILES__", JSON.stringify(files))
    .replaceAll("__VERSION__", JSON.stringify(version));

/** Membuat /sw.js dari src/sw.ts, beserta daftar file yang disimpan untuk dibuka saat offline. */
export function serviceWorker(): Plugin {
  let isDev = false;
  return {
    name: "chatara:service-worker",

    configResolved({ command }) {
      isDev = command === "serve";
    },

    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url === `/${FILE}`) request.url = `/${SOURCE}`;
        next();
      });
    },

    transform(code, id) {
      if (isDev && id.endsWith(SOURCE)) return fill(code, [], "dev");
    },

    buildStart() {
      if (!isDev) this.emitFile({ type: "chunk", id: SOURCE, fileName: FILE });
    },

    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const worker = bundle[FILE];
        const page = bundle["index.html"];
        if (worker?.type !== "chunk" || page?.type !== "asset") {
          throw new Error(`${FILE} atau index.html tidak ada di hasil build`);
        }
        const files = Object.keys(bundle).filter(isNeeded);
        const version = createHash("sha256").update(files.join()).update(page.source).digest("hex");
        const paths = files.map((file) => (file === "index.html" ? "/" : `/${file}`));
        worker.code = fill(worker.code, paths, version.slice(0, 12));
      },
    },
  };
}
