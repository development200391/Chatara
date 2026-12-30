import { describe, expect, test } from "vitest";
import { deviceName } from "../src/deviceName.ts";

const electron = (system: string) =>
  `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chatara/0.1.0 Chrome/150.0.0.0 Electron/45.8.2 Safari/537.36`;

describe("deviceName", () => {
  test.each([
    ["Windows NT 10.0; Win64; x64", "Chatara di Windows"],
    ["Macintosh; Intel Mac OS X 10_15_7", "Chatara di Mac"],
    ["X11; Linux x86_64", "Chatara di Linux"],
  ])("aplikasi desktop di %s", (system, name) => {
    expect(deviceName(electron(system))).toBe(name);
  });
});
