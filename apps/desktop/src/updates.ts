import { app } from "electron";
import { autoUpdater } from "electron-updater";

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** Mencari dan mengunduh versi baru di latar belakang. Selesai begitu siap dipasang. */
export function startUpdates(): Promise<void> {
  return new Promise((resolve) => {
    // Saat pengembangan tidak ada yang bisa diperbarui.
    if (!app.isPackaged) return;
    // Tanpa ini, kegagalannya dianggap kesalahan yang tidak ditangani. Nanti dicoba lagi.
    autoUpdater.on("error", (error) => console.error("Gagal memperbarui:", error.message));
    autoUpdater.once("update-downloaded", () => resolve());
    const check = () => autoUpdater.checkForUpdates().catch(() => {});
    check();
    setInterval(check, CHECK_EVERY_MS);
  });
}

/** Installer menampilkan kemajuannya tanpa bertanya apa-apa, lalu membuka aplikasinya lagi. */
export const installUpdate = () => autoUpdater.quitAndInstall();
