import {
  type ChatClient,
  callRecordOf,
  createChatClient,
  createCipher,
  createKeyring,
  type Keyring,
  titleOf,
} from "@chatara/client-core";
import { useKeyState } from "@chatara/client-core/react";
import type { User } from "@chatara/shared";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { AccountPage } from "./AccountPage.tsx";
import { api } from "./api.ts";
import { CallLayer } from "./CallLayer.tsx";
import { ChatList } from "./ChatList.tsx";
import { ChatRoom } from "./ChatRoom.tsx";
import { ContactPage } from "./ContactPage.tsx";
import { callMedia } from "./callMedia.ts";
import { type OpenedCrypto, useCrypto } from "./crypto.ts";
import { desktop } from "./desktop.ts";
import { GroupPage } from "./GroupPage.tsx";
import { NewChatPage } from "./NewChatPage.tsx";
import { NewGroupPage } from "./NewGroupPage.tsx";
import { showNotice } from "./notices.ts";
import { Page } from "./Page.tsx";
import { usePush } from "./push.ts";
import { useRoute } from "./route.ts";
import { openStore, type WebStore } from "./store.ts";
import { createTransport } from "./transport.ts";
import { UnlockPage } from "./UnlockPage.tsx";
import { FileSourceContext } from "./useFile.ts";

interface ChatAppProps {
  user: User;
  onChange: (user: User) => void;
  onLogout: () => void;
}

export function ChatApp(props: ChatAppProps) {
  const crypto = useCrypto();
  if (crypto) return <OpenedApp {...props} crypto={crypto} />;
  if (crypto === undefined) return null;
  return (
    <Page>
      <h1>Chatara belum bisa dibuka</h1>
      <p role="alert">
        Enkripsinya gagal disiapkan. Muat ulang halamannya, dan pastikan browsermu versi terbaru.
      </p>
      <button type="button" className="button" onClick={() => window.location.reload()}>
        Muat ulang
      </button>
    </Page>
  );
}

function OpenedApp({ user, crypto, onChange, onLogout }: ChatAppProps & { crypto: OpenedCrypto }) {
  const route = useRoute();
  const { chat, online } = useChat(user.id, crypto, onChange);
  const push = usePush(online);
  const source = useMemo(
    () =>
      chat && {
        files: chat.store.files,
        photos: chat.store.photos,
        transfers: chat.client.transfers,
        online,
      },
    [chat, online],
  );
  if (!chat || !source) return null;

  const { client, store } = chat;
  const selectedId = "id" in route ? route.id : undefined;

  return (
    <KeyGate keyring={client.keyring} online={online} onLogout={onLogout}>
      <FileSourceContext value={source}>
        <div className="app">
          <CallLayer calls={client.calls} store={store} user={user} />
          <div className="chat-app" data-page={route.page}>
            <ChatList
              store={store}
              user={user}
              selectedId={selectedId}
              online={online}
              push={push}
            />
            <main>
              {route.page === "list" && <p className="empty">Pilih chat, atau mulai yang baru.</p>}
              {route.page === "chat" && (
                <ChatRoom key={route.id} id={route.id} client={client} store={store} user={user} />
              )}
              {route.page === "new" && (
                <div className="page">
                  <NewChatPage client={client} store={store} user={user} />
                </div>
              )}
              {route.page === "newGroup" && (
                <div className="page">
                  <NewGroupPage client={client} store={store} user={user} />
                </div>
              )}
              {route.page === "group" && (
                <div className="page">
                  <GroupPage
                    key={route.id}
                    id={route.id}
                    client={client}
                    store={store}
                    user={user}
                  />
                </div>
              )}
              {route.page === "contact" && (
                <div className="page">
                  <ContactPage
                    key={route.id}
                    id={route.id}
                    client={client}
                    store={store}
                    user={user}
                  />
                </div>
              )}
              {route.page === "account" && (
                <div className="page">
                  <AccountPage
                    user={user}
                    client={client}
                    push={push}
                    onChange={onChange}
                    onLogout={onLogout}
                  />
                </div>
              )}
            </main>
          </div>
        </div>
      </FileSourceContext>
    </KeyGate>
  );
}

interface KeyGateProps {
  keyring: Keyring;
  online: boolean;
  onLogout: () => void;
  children: ReactNode;
}

/** Chatnya baru terbuka setelah kunci akunnya ada di perangkat ini. */
function KeyGate({ keyring, online, onLogout, children }: KeyGateProps) {
  const state = useKeyState(keyring);
  if (state === "ready") return children;
  return (
    <Page>
      {state === "locked" ? (
        <UnlockPage keyring={keyring} onLogout={onLogout} />
      ) : (
        <p role="status">{online ? "Menyiapkan chatmu" : "Menghubungkan ke server"}</p>
      )}
    </Page>
  );
}

/** `crypto` dan `onProfileChange` harus tetap sama di antara render. */
function useChat(userId: string, crypto: OpenedCrypto, onProfileChange: (user: User) => void) {
  const [chat, setChat] = useState<{ client: ChatClient; store: WebStore }>();
  const [online, setOnline] = useState(false);

  useEffect(() => {
    const store = openStore(userId);
    const own = { userId, store: store.keys, crypto: crypto.device };
    const keyring = createKeyring({ ...own, api: api.keys });
    const client = createChatClient({
      url: desktop?.serverUrl,
      userId,
      api: api.chat,
      store,
      keyring,
      cipher: createCipher({ ...own, api: api.cipher, keyring }),
      files: createTransport(store, crypto.files),
      onOnlineChange: setOnline,
      onProfileChange,
      isVisible: () => document.visibilityState === "visible",
      onUnseenMessage:
        desktop &&
        (async (message) => {
          const { conversationId, kind } = message;
          const conversation = await store.getConversation(conversationId);
          const title = conversation ? titleOf(conversation, userId) : "Chatara";
          const text = kind === "call" ? callRecordOf(message, userId)?.text : undefined;
          showNotice({ conversationId, title, text });
        }),
      media: callMedia,
    });
    client.start();
    let isStopped = false;
    // Kalau gagal dibaca, keadaannya tetap ditanyakan ke server.
    keyring
      .load()
      .catch(() => {})
      .then(() => {
        if (!isStopped) setChat({ client, store });
      });
    const { handleVisibility } = client;
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      isStopped = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      client.stop();
      store.close();
    };
  }, [userId, crypto, onProfileChange]);

  return { chat, online };
}
