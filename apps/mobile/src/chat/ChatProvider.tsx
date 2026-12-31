import "./crypto.ts";
import { type ChatClient, createChatClient } from "@chatara/client-core";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { api } from "../api.ts";
import { setLiveCalls } from "../calls/live.ts";
import { callMedia } from "../calls/media.ts";
import { API_URL } from "../config.ts";
import { useSession } from "../session.tsx";
import { deleteStore, openStore } from "./database.ts";
import { deleteFiles, type LocalFiles, openFiles } from "./files.ts";
import type { SqliteStore } from "./store.ts";

export interface Chat {
  client: ChatClient;
  store: SqliteStore;
  files: LocalFiles;
}

const ChatContext = createContext<(Chat & { online: boolean }) | undefined>(undefined);

/** `undefined` selama belum login. */
export const useChat = () => useContext(ChatContext);

/** Menyimpan dan mengirim pesan selama pengguna login. */
export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, setUser, signedOutId } = useSession();
  const [chat, setChat] = useState<Chat>();
  const [online, setOnline] = useState(false);
  const userId = user?.name ? user.id : undefined;

  useEffect(() => {
    if (!userId) return;
    const store = openStore(userId);
    const files = openFiles(userId);
    const client = createChatClient({
      url: API_URL,
      userId,
      api: api.chat,
      store,
      files,
      onOnlineChange: setOnline,
      onProfileChange: setUser,
      isVisible: () => AppState.currentState === "active",
      media: callMedia,
    });
    client.start();
    setLiveCalls(client.calls);
    setChat({ client, store, files });
    const appState = AppState.addEventListener("change", client.handleVisibility);
    return () => {
      appState.remove();
      setChat(undefined);
      client.stop();
      setLiveCalls(undefined);
      store.close();
    };
  }, [userId, setUser]);

  // Harus setelah efek di atas, karena penyimpanannya baru bisa dihapus setelah ditutup.
  useEffect(() => {
    if (!signedOutId) return;
    deleteStore(signedOutId).catch(() => {});
    deleteFiles(signedOutId);
  }, [signedOutId]);

  const value = useMemo(() => chat && { ...chat, online }, [chat, online]);
  return <ChatContext value={value}>{children}</ChatContext>;
}
