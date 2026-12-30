import { createApi } from "@chatara/client-core";
import { API_URL } from "./config.ts";
import { deviceName } from "./deviceName.ts";
import { refreshTokens } from "./storage.ts";

export const api = createApi({
  url: API_URL,
  device: { platform: "android", name: deviceName() },
  refreshTokens,
});
