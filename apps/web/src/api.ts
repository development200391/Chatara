import { createApi } from "@chatara/client-core";
import { desktop } from "./desktop.ts";
import { deviceName } from "./deviceName.ts";

export const api = createApi({
  device: { platform: desktop ? "desktop" : "web", name: deviceName(navigator.userAgent) },
  ...(desktop && { refreshTokens: { read: desktop.readToken, write: desktop.writeToken } }),
});
