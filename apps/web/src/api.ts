import { createApi } from "@chatara/client-core";
import { deviceName } from "./deviceName.ts";

export const api = createApi({
  device: { platform: "web", name: deviceName(navigator.userAgent) },
});
