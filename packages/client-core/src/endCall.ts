import type { ClientEvents, ServerEvents } from "@chatara/shared";
import { io, type Socket } from "socket.io-client";
import type { ChatApi } from "./client.ts";

/** Batas seluruhnya, termasuk menyambung. */
const TIMEOUT_MS = 15_000;
/** Yang sudah berakhir tidak dikabarkan lagi oleh server. */
const REPLY_TIMEOUT_MS = 3000;

interface EndCallOptions {
  url: string;
  api: Pick<ChatApi, "accessToken">;
  id: string;
}

/**
 * Menolak atau menutup panggilan tanpa menjalankan seluruh aplikasinya, contohnya dari notifikasi
 * di HP yang aplikasinya sedang ditutup. Selesai juga kalau servernya tidak terjangkau: deringnya
 * di tempat penelepon berhenti sendiri.
 */
export function endCall({ url, api, id }: EndCallOptions): Promise<void> {
  return new Promise((resolve) => {
    let isRenewed = false;
    const socket: Socket<ServerEvents, ClientEvents> = io(url, {
      forceNew: true,
      transports: ["websocket"],
      auth: (send) => {
        api.accessToken(isRenewed).then(
          (token) => send({ token }),
          () => send({}),
        );
      },
    });
    const finish = () => {
      clearTimeout(timer);
      socket.disconnect();
      resolve();
    };
    let timer = setTimeout(finish, TIMEOUT_MS);

    socket.on("connect", () => {
      socket.emit("call:end", id);
      clearTimeout(timer);
      timer = setTimeout(finish, REPLY_TIMEOUT_MS);
    });
    socket.on("call:ended", ({ callId }) => {
      if (callId === id) finish();
    });
    socket.on("connect_error", () => {
      // Socket.IO tidak mencoba lagi sendiri kalau yang menolak servernya.
      if (socket.active || isRenewed) return;
      isRenewed = true;
      socket.connect();
    });
  });
}
