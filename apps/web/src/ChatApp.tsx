import { type ChatClient, createChatClient, type LocalStore } from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { useEffect, useState } from "react";
import { AccountPage } from "./AccountPage.tsx";
import { api } from "./api.ts";
import { ChatList } from "./ChatList.tsx";
import { ChatRoom } from "./ChatRoom.tsx";
import { NewChatPage } from "./NewChatPage.tsx";
import { useRoute } from "./route.ts";
import { openStore } from "./store.ts";

interface ChatAppProps {
  user: User;
  onChange: (user: User) => void;
  onLogout: () => void;
}

export function ChatApp({ user, onChange, onLogout }: ChatAppProps) {
  const route = useRoute();
  const { chat, online } = useChat(user.id);
  if (!chat) return null;

  const { client, store } = chat;
  const selectedId = route.page === "chat" ? route.id : undefined;

  return (
    <div className="chat-app" data-page={route.page}>
      <ChatList store={store} user={user} selectedId={selectedId} online={online} />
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
        {route.page === "account" && (
          <div className="page">
            <AccountPage user={user} onChange={onChange} onLogout={onLogout} />
          </div>
        )}
      </main>
    </div>
  );
}

function useChat(userId: string) {
  const [chat, setChat] = useState<{ client: ChatClient; store: LocalStore }>();
  const [online, setOnline] = useState(false);

  useEffect(() => {
    const store = openStore(userId);
    const client = createChatClient({ userId, api: api.chat, store, onOnlineChange: setOnline });
    client.start();
    setChat({ client, store });
    return () => {
      client.stop();
      store.close();
    };
  }, [userId]);

  return { chat, online };
}
