import { type ClientEvents, type ServerEvents, serverEventSchemas } from "@chatara/shared";
import type { Socket } from "socket.io-client";

type CheckedEvent = keyof typeof serverEventSchemas;
/** Socket.IO tidak bisa mencocokkan tipenya kalau nama event-nya belum pasti. */
type Listener = (...all: unknown[]) => void;
type AnySocket = { on(name: string, listener: Listener): unknown };

/**
 * Mendengarkan event dari server, setelah bentuk isinya diperiksa. Yang tidak cocok diabaikan,
 * karena isinya dipakai sebagai nama berkas dan disimpan di perangkat.
 */
export function listen<Name extends CheckedEvent>(
  socket: Socket<ServerEvents, ClientEvents>,
  name: Name,
  handler: ServerEvents[Name],
) {
  (socket as AnySocket).on(name, (data, ...rest) => {
    const result = serverEventSchemas[name].safeParse(data);
    if (result.success) (handler as Listener)(result.data, ...rest);
  });
}
