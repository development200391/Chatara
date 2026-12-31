import { join, normalize, sep } from "node:path";

export const SCHEME = "app";
export const ORIGIN = `${SCHEME}://chatara`;

/** Permintaan ke server, sama dengan yang diteruskan Vite saat pengembangan. */
export const isForServer = (pathname: string) => /^\/(v1|health)(\/|$)/.test(pathname);

/** Lokasi berkas halaman di dalam `folder`. `undefined` kalau menunjuk ke luar folder itu. */
export function fileFor(folder: string, pathname: string): string | undefined {
  const file = join(folder, normalize(decodeURIComponent(pathname)));
  if (!file.startsWith(folder + sep)) return undefined;
  return pathname === "/" ? join(folder, "index.html") : file;
}

/** Aplikasinya hanya satu halaman, dan yang berubah hanya bagian setelah "#". */
export const isOwnPage = (url: string) => url.replace(/#.*/, "") === `${ORIGIN}/`;

/** Jawaban server hanya data. Kalau sampai terbuka sebagai halaman, isinya tidak boleh berjalan. */
export const answerPolicy = "default-src 'none'; sandbox";

/** Halamannya hanya boleh menjalankan kode dari aplikasi ini sendiri. */
export const contentPolicy = (serverUrl: string) =>
  [
    "default-src 'self'",
    // Untuk pustaka enkripsinya. Yang diizinkan hanya WebAssembly, eval tetap tidak.
    "script-src 'self' 'wasm-unsafe-eval'",
    // File dikirim langsung ke penyimpanannya, yang alamatnya baru diketahui dari server.
    `connect-src 'self' https: ${serverUrl} ${serverUrl.replace(/^http/, "ws")}`,
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
  ].join("; ");
