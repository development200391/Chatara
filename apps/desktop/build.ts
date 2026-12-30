// Menggabungkan kode Electron menjadi satu berkas per bagian, jadi installernya tidak perlu
// membawa node_modules.
import { cpSync, rmSync } from "node:fs";
import { build } from "esbuild";

const serverUrl = process.env.CHATARA_SERVER_URL ?? "http://127.0.0.1:4000";
const logo = "../../assets/logo";

rmSync("dist", { recursive: true, force: true });
await build({
  entryPoints: ["src/main.ts", "src/preload.ts"],
  outdir: "dist",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  define: { SERVER_URL: JSON.stringify(new URL(serverUrl).origin) },
});
cpSync("../web/dist", "dist/web", { recursive: true });
cpSync(`${logo}/chatara-desktop.ico`, "dist/icon.ico");
cpSync(`${logo}/png/icon-rounded-512.png`, "dist/icon.png");
