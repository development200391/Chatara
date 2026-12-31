import { join } from "node:path";
import { app, type BrowserWindow, ipcMain, Menu, nativeImage, Tray } from "electron";
import { APP_ID } from "./config.ts";
import { registerScheme, servePage } from "./page.ts";
import { deviceKey, refreshToken } from "./secret.ts";
import { installUpdate, startUpdates } from "./updates.ts";
import { createWindow, setMenu } from "./window.ts";

let window: BrowserWindow | undefined;
let tray: Tray | undefined;
/** Menutup jendela hanya menyembunyikannya, kecuali memang mau keluar. */
let isQuitting = false;

function show() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function createTray() {
  const isWindows = process.platform === "win32";
  const image = nativeImage.createFromPath(join(__dirname, isWindows ? "icon.ico" : "icon.png"));
  const tray = new Tray(isWindows ? image : image.resize({ width: 18, height: 18 }));
  tray.setToolTip("Chatara");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Buka Chatara", click: show },
      { type: "separator" },
      { label: "Keluar dari aplikasi", click: () => app.quit() },
    ]),
  );
  tray.on("click", show);
  return tray;
}

/** Windows butuh gambar kecil untuk menampilkan jumlahnya, dan yang lain cukup angkanya. */
function setUnread(count: number, badge: string | null) {
  const label = count > 0 ? `${count} pesan belum dibaca` : "";
  tray?.setToolTip(label ? `Chatara, ${label}` : "Chatara");
  if (process.platform === "win32") {
    window?.setOverlayIcon(badge ? nativeImage.createFromDataURL(badge) : null, label);
  } else {
    app.setBadgeCount(count);
  }
}

function start() {
  app.setAppUserModelId(APP_ID);
  servePage();
  setMenu();

  const updateReady = startUpdates();
  ipcMain.handle("token:read", refreshToken.read);
  ipcMain.handle("token:write", (_event, token: string | null) => refreshToken.write(token));
  ipcMain.handle("key:read", deviceKey.read);
  ipcMain.handle("key:write", (_event, key: string | null) => deviceKey.write(key));
  ipcMain.handle("update:ready", () => updateReady);
  ipcMain.on("update:install", () => {
    isQuitting = true;
    installUpdate();
  });
  ipcMain.on("show", show);
  ipcMain.on("unread", (_event, count: number, badge: string | null) => setUnread(count, badge));

  window = createWindow();
  window.once("ready-to-show", show);
  window.on("close", (event) => {
    if (isQuitting) return;
    event.preventDefault();
    window?.hide();
  });
  tray = createTray();
}

registerScheme();
// Dibuka lagi selagi berjalan di tray: yang lama dimunculkan, bukan membuat yang kedua.
if (app.requestSingleInstanceLock()) {
  app.on("second-instance", show);
  app.on("activate", show);
  app.on("before-quit", () => {
    isQuitting = true;
  });
  app.whenReady().then(start);
} else {
  app.quit();
}
