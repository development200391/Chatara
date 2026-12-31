import { beforeEach, describe, expect, test, vi } from "vitest";
import { createWindow } from "../src/window.ts";

const { openExternal, setWindowOpenHandler } = vi.hoisted(() => {
  // Biasanya diisi saat build.
  vi.stubGlobal("SERVER_URL", "https://chat.contoh.id");
  return { openExternal: vi.fn(), setWindowOpenHandler: vi.fn() };
});

vi.mock("electron", () => ({
  BrowserWindow: class {
    webContents = { setWindowOpenHandler, on: () => {} };
    loadURL() {}
  },
  Menu: {},
  nativeTheme: { shouldUseDarkColors: false },
  shell: { openExternal },
}));

type Handler = (details: { url: string }) => { action: string };
const openWindow = (url: string) => {
  createWindow();
  const [handler] = setWindowOpenHandler.mock.lastCall as [Handler];
  return handler({ url });
};

describe("jendela baru", () => {
  beforeEach(() => {
    openExternal.mockClear();
  });

  test.each(["/privasi", "/syarat.html", "/"])("halaman server %s dibuka di browser", (path) => {
    const url = `https://chat.contoh.id${path}`;
    expect(openWindow(url)).toEqual({ action: "deny" });
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(url);
  });

  test.each([
    "https://jahat.id/",
    "https://chat.contoh.id.jahat.id/",
    "https://chat.contoh.id@jahat.id/",
    "https://chat.contoh.id",
    "http://chat.contoh.id/",
    "file:///C:/Windows/System32/calc.exe",
    "app://chatara/",
    "javascript:alert(1)",
  ])("%s tidak dibuka sama sekali", (url) => {
    expect(openWindow(url)).toEqual({ action: "deny" });
    expect(openExternal).not.toHaveBeenCalled();
  });
});
