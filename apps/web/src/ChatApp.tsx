import { type ChatClient, callRecordOf, createChatClient, titleOf } from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { useEffect, useMemo, useState } from "react";
import { AccountPage } from "./AccountPage.tsx";
import { api } from "./api.ts";
import { CallLayer } from "./CallLayer.tsx";
import { ChatList } from "./ChatList.tsx";
import { ChatRoom } from "./ChatRoom.tsx";
import { ContactPage } from "./ContactPage.tsx";
import { callMedia } from "./callMedia.ts";
import { desktop } from "./desktop.ts";
import { GroupPage } from "./GroupPage.tsx";
import { NewChatPage } from "./NewChatPage.tsx";
import { NewGroupPage } from "./NewGroupPage.tsx";
import { showNotice } from "./notices.ts";
import { usePush } from "./push.ts";
import { useRoute } from "./route.ts";
import { openStore, type WebStore } from "./store.ts";
import { createTransport } from "./transport.ts";
import { FileSourceContext } from "./useFile.ts";

interface ChatAppProps {
  user: User;
  onChange: (user: User) => void;
  onLogout: () => void;
}

export function ChatApp({ user, onChange, onLogout }: ChatAppProps) {
  const route = useRoute();
  const { chat, online } = useChat(user.id, onChange);
  const push = usePush(online);
  const source = useMemo(
    () => chat && { files: chat.store.files, transfers: chat.client.transfers, online },
    [chat, online],
  );
  if (!chat || !source) return null;

  const { client, store } = chat;
  const selectedId = "id" in route ? route.id : undefined;

  return (
    <FileSourceContext value={source}>
      <div className="app">
        <CallLayer calls={client.calls} store={store} user={user} />
        <div className="chat-app" data-page={route.page}>
          <ChatList store={store} user={user} selectedId={selectedId} online={online} push={push} />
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
                <GroupPage key={route.id} id={route.id} client={client} store={store} user={user} />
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
  );
}

/** `onProfileChange` harus tetap sama di antara render. */
function useChat(userId: string, onProfileChange: (user: User) => void) {
  const [chat, setChat] = useState<{ client: ChatClient; store: WebStore }>();
  const [online, setOnline] = useState(false);

  useEffect(() => {
    const store = openStore(userId);
    const client = createChatClient({
      url: desktop?.serverUrl,
      userId,
      api: api.chat,
      store,
      files: createTransport(store.files),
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
    setChat({ client, store });
    const { reportVisibility } = client.activity;
    document.addEventListener("visibilitychange", reportVisibility);
    return () => {
      document.removeEventListener("visibilitychange", reportVisibility);
      client.stop();
      store.close();
    };
  }, [userId, onProfileChange]);

  return { chat, online };
}
