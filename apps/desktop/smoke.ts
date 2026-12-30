// Membuka aplikasi yang sudah dipasang dan memastikan halamannya tampil. Dipakai GitHub Actions di
// komputer yang masih bersih: node smoke.ts <berkas aplikasi> [argumen tambahan]
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [file, ...args] = process.argv.slice(2);
if (!file) throw new Error("Berkas aplikasinya belum disebutkan");

const data = mkdtempSync(join(tmpdir(), "chatara-"));
const app = spawn(file, [...args, "--remote-debugging-port=0", `--user-data-dir=${data}`], {
  stdio: "inherit",
});

/** Dicoba terus sampai berhasil, karena aplikasinya butuh waktu untuk terbuka. */
async function until<T>(attempt: () => T | Promise<T>): Promise<T> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

/** Menjalankan kode di halaman aplikasinya. */
function run(address: string, expression: string) {
  return new Promise<unknown>((resolve, reject) => {
    const socket = new WebSocket(address);
    const timer = setTimeout(() => reject(new Error("Halamannya tidak menjawab")), 20_000);
    socket.onerror = () => reject(new Error("Tidak bisa tersambung ke halamannya"));
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    socket.onmessage = ({ data }) => {
      clearTimeout(timer);
      socket.close();
      resolve(JSON.parse(String(data)).result.result.value);
    };
  });
}

function expect(name: string, actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`${name}: ${actual}, seharusnya ${expected}`);
  console.log(`${name}: ${actual}`);
}

try {
  const page = await until(async () => {
    const [port] = readFileSync(join(data, "DevToolsActivePort"), "utf8").split("\n");
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = pages.find((page: { type: string }) => page.type === "page");
    if (!page) throw new Error("Jendelanya belum terbuka");
    return page as { url: string; webSocketDebuggerUrl: string };
  });
  const address = page.webSocketDebuggerUrl;
  expect("Alamat", new URL(page.url).protocol, "app:");
  await until(async () =>
    expect(
      "Judul",
      await run(address, "document.querySelector('h1')?.textContent"),
      "Masuk atau daftar",
    ),
  );
  const token = "desktop.writeToken('uji').then(() => desktop.readToken())";
  expect("Token", await run(address, token), "uji");
} finally {
  app.kill();
}
