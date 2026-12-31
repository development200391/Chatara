import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { serviceWorker } from "./serviceWorker.ts";

// .env hanya ada di folder utama, supaya semuanya cukup diatur di satu tempat.
const ENV_DIR = "../..";

const LEGAL = ["OPERATOR", "CONTACT", "LEGAL_DATE", "SERVER_COUNTRY", "SMS_SERVICE"];

/** Mengisi halaman hukum. Yang belum diisi terlihat jelas, supaya tidak terbit tanpa disadari. */
function legalPages(values: Record<string, string>): Plugin {
  return {
    name: "chatara:legal",
    transformIndexHtml: {
      order: "pre",
      handler: (html) =>
        LEGAL.reduce(
          (html, name) =>
            html.replaceAll(`%VITE_${name}%`, values[`VITE_${name}`] || "[belum diisi]"),
          html,
        ),
    },
  };
}

export default defineConfig(({ mode }) => {
  const { PORT = "4000", ...values } = loadEnv(mode, ENV_DIR, ["PORT", "VITE_"]);

  return {
    plugins: [react(), serviceWorker(), legalPages(values)],
    build: {
      rolldownOptions: { input: ["index.html", "unduh.html", "privasi.html", "syarat.html"] },
    },
    server: {
      port: 5173,
      proxy: {
        "/health": `http://127.0.0.1:${PORT}`,
        "/v1": `http://127.0.0.1:${PORT}`,
        "/socket.io": { target: `http://127.0.0.1:${PORT}`, ws: true },
      },
    },
  };
});
