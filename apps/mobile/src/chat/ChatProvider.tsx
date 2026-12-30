import "./crypto.ts";
import { type ChatClient, createChatClient } from "@chatara/client-core";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { api } from "../api.ts";
import { API_URL } from "../config.ts";
import { useSession } from "../session.tsx";
import { deleteStore, openStore } from "./database.ts";
import type { SqliteStore } from "./store.ts";

interface Chat {
  client: ChatClient;
  store: SqliteStore;
}

const ChatContext = createContext<(Chat & { online: boolean }) | undefined>(undefined);

/** `undefined` selama belum login. */
export const useChat = () => useContext(ChatContext);

/** Menyimpan dan mengirim pesan selama pengguna login. */
export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, signedOutId } = useSession();
  const [chat, setChat] = useState<Chat>();
  const [online, setOnline] = useState(false);
  const userId = user?.name ? user.id : undefined;

  useEffect(() => {
    if (!userId) return;
    const store = openStore(userId);
    const client = createChatClient({
      url: API_URL,
      userId,
      api: api.chat,
      store,
      onOnlineChange: setOnline,
      isVisible: () => AppState.currentState === "active",
    });
    client.start();
    setChat({ client, store });
    return () => {
      setChat(undefined);
      client.stop();
      store.close();
    };
  }, [userId]);

  // Harus setelah efek di atas, karena penyimpanannya baru bisa dihapus setelah ditutup.
  useEffect(() => {
    if (signedOutId) deleteStore(signedOutId).catch(() => {});
  }, [signedOutId]);

  const value = useMemo(() => chat && { ...chat, online }, [chat, online]);
  return <ChatContext value={value}>{children}</ChatContext>;
}
