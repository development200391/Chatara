import { join } from "node:path";
import { BrowserWindow, Menu, type MenuItemConstructorOptions, nativeTheme, shell } from "electron";
import { serverUrl } from "./config.ts";
import { isOwnPage, ORIGIN } from "./routes.ts";

const editItems: MenuItemConstructorOptions[] = [
  { role: "cut", label: "Potong" },
  { role: "copy", label: "Salin" },
  { role: "paste", label: "Tempel" },
  { role: "selectAll", label: "Pilih semua" },
];

/** Di Windows dan Linux menunya baru terlihat setelah menekan Alt. */
export function setMenu() {
  const isMac = process.platform === "darwin";
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac ? [{ role: "appMenu" } as const] : []),
      { label: "Edit", submenu: editItems },
      {
        label: "Tampilan",
        submenu: [
          { role: "zoomIn", label: "Perbesar" },
          { role: "zoomOut", label: "Perkecil" },
          { role: "resetZoom", label: "Ukuran asli" },
          { role: "togglefullscreen", label: "Layar penuh" },
        ],
      },
      ...(isMac ? [{ role: "windowMenu" } as const] : []),
    ]),
  );
}

export function createWindow() {
  const window = new BrowserWindow({
    name: "utama",
    windowStatePersistence: true,
    width: 1100,
    height: 760,
    minWidth: 360,
    minHeight: 480,
    show: false,
    autoHideMenuBar: true,
    icon: join(__dirname, "icon.png"),
    // Sama dengan halamannya, supaya tidak berkedip saat dibuka.
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1f0a1a" : "#ffffff",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Dering panggilan masuk harus terdengar walau jendelanya belum pernah diklik.
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  const { webContents } = window;
  webContents.setWindowOpenHandler(({ url }) => {
    // Hanya halaman di server Chatara sendiri, contohnya kebijakan privasi.
    if (url.startsWith(`${serverUrl}/`)) shell.openExternal(url);
    return { action: "deny" };
  });
  webContents.on("will-navigate", (event) => {
    if (!isOwnPage(event.url)) event.preventDefault();
  });
  webContents.on("context-menu", (_event, { isEditable, selectionText }) => {
    if (isEditable) Menu.buildFromTemplate(editItems).popup({ window });
    else if (selectionText) {
      Menu.buildFromTemplate([{ role: "copy", label: "Salin" }]).popup({ window });
    }
  });

  window.loadURL(`${ORIGIN}/`);
  return window;
}
