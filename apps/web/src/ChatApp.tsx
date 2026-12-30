import { type ChatClient, createChatClient } from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { useEffect, useState } from "react";
import { AccountPage } from "./AccountPage.tsx";
import { api } from "./api.ts";
import { ChatList } from "./ChatList.tsx";
import { ChatRoom } from "./ChatRoom.tsx";
import { GroupPage } from "./GroupPage.tsx";
import { NewChatPage } from "./NewChatPage.tsx";
import { NewGroupPage } from "./NewGroupPage.tsx";
import { usePush } from "./push.ts";
import { useRoute } from "./route.ts";
import { openStore, type WebStore } from "./store.ts";
import { createTransport } from "./transport.ts";

interface ChatAppProps {
  user: User;
  onChange: (user: User) => void;
  onLogout: () => void;
}

export function ChatApp({ user, onChange, onLogout }: ChatAppProps) {
  const route = useRoute();
  const { chat, online } = useChat(user.id);
  const push = usePush(online);
  if (!chat) return null;

  const { client, store } = chat;
  const selectedId = "id" in route ? route.id : undefined;

  return (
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
        {route.page === "account" && (
          <div className="page">
            <AccountPage user={user} push={push} onChange={onChange} onLogout={onLogout} />
          </div>
        )}
      </main>
    </div>
  );
}

function useChat(userId: string) {
  const [chat, setChat] = useState<{ client: ChatClient; store: WebStore }>();
  const [online, setOnline] = useState(false);

  useEffect(() => {
    const store = openStore(userId);
    const client = createChatClient({
      userId,
      api: api.chat,
      store,
      files: createTransport(store.files),
      onOnlineChange: setOnline,
      isVisible: () => document.visibilityState === "visible",
    });
    client.start();
    setChat({ client, store });
    return () => {
      client.stop();
      store.close();
    };
  }, [userId]);

  return { chat, online };
}
