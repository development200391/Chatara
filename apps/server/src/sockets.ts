import type { ClientEvents, ServerEvents } from "@chatara/shared";
import type { DefaultEventsMap, Server, Socket } from "socket.io";
import type { Session } from "./auth/tokens.ts";

export interface SocketData {
  session: Session;
  /** Aplikasinya sedang terlihat di layar. */
  isActive?: boolean;
  /** Orang yang statusnya sedang dilihat. */
  watching?: string | null;
}

export type ChatServer = Server<ClientEvents, ServerEvents, DefaultEventsMap, SocketData>;
export type ChatSocket = Socket<ClientEvents, ServerEvents, DefaultEventsMap, SocketData>;

/** Semua sambungan milik seseorang. */
export const userRoom = (userId: string) => `user:${userId}`;
