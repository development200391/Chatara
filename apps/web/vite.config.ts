import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { serviceWorker } from "./serviceWorker.ts";

export default defineConfig(({ mode }) => {
  // Port server dibaca dari .env di folder utama, supaya cukup diatur di satu tempat.
  const { PORT = "4000" } = loadEnv(mode, "../..", "PORT");

  return {
    plugins: [react(), serviceWorker()],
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
