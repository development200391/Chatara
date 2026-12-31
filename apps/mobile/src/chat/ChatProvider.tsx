import "./crypto.ts";
import {
  type ChatClient,
  createChatClient,
  createCipher,
  createKeyring,
  type KeyState,
} from "@chatara/client-core";
import { useKeyState } from "@chatara/client-core/react";
import type { DeviceCrypto } from "@chatara/crypto";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { api } from "../api.ts";
import { setLiveCalls } from "../calls/live.ts";
import { callMedia } from "../calls/media.ts";
import { API_URL } from "../config.ts";
import { forgetDeviceKey, openCrypto } from "../crypto.ts";
import { useSession } from "../session.tsx";
import { deleteStore, openStore } from "./database.ts";
import { deleteFiles, type LocalFiles, openFiles } from "./files.ts";
import type { SqliteStore } from "./store.ts";

export interface Chat {
  client: ChatClient;
  store: SqliteStore;
  files: LocalFiles;
}

interface ChatStatus {
  online: boolean;
  /** Chatnya baru boleh dibuka kalau sudah `ready`. */
  keyState: KeyState;
}

const ChatContext = createContext<(Chat & ChatStatus) | undefined>(undefined);

/** `undefined` selama belum login, atau penyimpanannya masih dibuka. */
export const useChat = () => useContext(ChatContext);

/** Menyimpan dan mengirim pesan selama pengguna login. */
export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, setUser, signedOutId } = useSession();
  const [chat, setChat] = useState<Chat>();
  const [online, setOnline] = useState(false);
  const userId = user?.name ? user.id : undefined;

  const crypto = useCrypto(userId);
  const keyState = useKeyState(chat?.client.keyring);

  useEffect(() => {
    if (!userId || !crypto) return;
    const store = openStore(userId);
    const files = openFiles(userId);
    const own = { userId, store: store.keys, crypto };
    const keyring = createKeyring({ ...own, api: api.keys });
    const client = createChatClient({
      url: API_URL,
      userId,
      api: api.chat,
      store,
      keyring,
      cipher: createCipher({ ...own, api: api.cipher, keyring }),
      files,
      onOnlineChange: setOnline,
      onProfileChange: setUser,
      isVisible: () => AppState.currentState === "active",
      media: callMedia,
    });
    client.start();
    setLiveCalls(client.calls);
    let isStopped = false;
    // Kalau gagal dibaca, keadaannya tetap ditanyakan ke server.
    keyring
      .load()
      .catch(() => {})
      .then(() => {
        if (!isStopped) setChat({ client, store, files });
      });
    const appState = AppState.addEventListener("change", client.handleVisibility);
    return () => {
      isStopped = true;
      appState.remove();
      setChat(undefined);
      client.stop();
      setLiveCalls(undefined);
      store.close();
    };
  }, [userId, crypto, setUser]);

  // Harus setelah efek di atas, karena penyimpanannya baru bisa dihapus setelah ditutup.
  useEffect(() => {
    if (!signedOutId) return;
    forgetDeviceKey();
    deleteStore(signedOutId).catch(() => {});
    deleteFiles(signedOutId);
  }, [signedOutId]);

  const value = useMemo(() => chat && { ...chat, online, keyState }, [chat, online, keyState]);
  return <ChatContext value={value}>{children}</ChatContext>;
}

/** Disiapkan setiap ada yang masuk, karena kuncinya dihapus saat keluar. */
function useCrypto(userId: string | undefined) {
  const [crypto, setCrypto] = useState<DeviceCrypto>();
  const [failure, setFailure] = useState<Error>();

  useEffect(() => {
    if (!userId) return;
    let isStopped = false;
    openCrypto().then((ready) => {
      if (!isStopped) setCrypto(() => ready);
    }, setFailure);
    return () => {
      isStopped = true;
      setCrypto(undefined);
    };
  }, [userId]);

  // Tanpa enkripsi tidak ada yang bisa dibuka. Lebih baik ketahuan daripada layarnya kosong.
  if (failure) throw failure;
  return crypto;
}
