import type { DesktopBridge } from "@chatara/shared";
import { contextBridge, ipcRenderer } from "electron";
import { serverUrl } from "./config.ts";

const SIZE = 32;

/** Lingkaran kecil berisi angka, untuk ditempel di ikon taskbar Windows. */
function drawBadge(count: number): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d");
  if (count === 0 || !context) return null;
  const text = count > 9 ? "9+" : String(count);
  context.fillStyle = "#ffb52e";
  context.arc(SIZE / 2, SIZE / 2, SIZE / 2, 0, 2 * Math.PI);
  context.fill();
  context.fillStyle = "#1f0a1a";
  context.font = `bold ${text.length > 1 ? 18 : 24}px sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, SIZE / 2, SIZE / 2 + 2);
  return canvas.toDataURL();
}

const bridge: DesktopBridge = {
  serverUrl,
  readToken: () => ipcRenderer.invoke("token:read"),
  writeToken: (token) => ipcRenderer.invoke("token:write", token),
  readDeviceKey: () => ipcRenderer.invoke("key:read"),
  writeDeviceKey: (key) => ipcRenderer.invoke("key:write", key),
  setUnread: (count) => ipcRenderer.send("unread", count, drawBadge(count)),
  show: () => ipcRenderer.send("show"),
  whenUpdateReady: () => ipcRenderer.invoke("update:ready"),
  restart: () => ipcRenderer.send("update:install"),
};

contextBridge.exposeInMainWorld("desktop", bridge);
