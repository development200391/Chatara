import {
  formatCount,
  formatShort,
  type LocalStore,
  photoOf,
  previewOf,
  titleOf,
} from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { Avatar } from "./Avatar.tsx";
import { Logo } from "./Page.tsx";
import { PushBanner } from "./PushBanner.tsx";
import type { Push } from "./push.ts";
import { paths } from "./route.ts";

interface ChatListProps {
  store: LocalStore;
  user: User;
  selectedId: string | undefined;
  online: boolean;
  push: Push;
}

export function ChatList({ store, user, selectedId, online, push }: ChatListProps) {
  const chats = useLiveQuery(() => store.listChats(), [store]);

  return (
    <nav className="sidebar" aria-label="Daftar chat">
      <header className="bar">
        <Logo />
        <a className="link" href={paths.account}>
          Akun
        </a>
      </header>
      {!online && (
        <p className="offline" role="status">
          Menunggu jaringan. Pesanmu terkirim otomatis setelah tersambung.
        </p>
      )}
      {chats && chats.length > 0 && <PushBanner {...push} />}
      <ul className="chats">
        {chats?.map((chat) => {
          const { conversation, last, unread } = chat;
          const title = titleOf(conversation, user.id);
          return (
            <li key={conversation.id}>
              <a
                href={paths.chat(conversation.id)}
                aria-current={conversation.id === selectedId ? "page" : undefined}
              >
                <Avatar name={title} photo={photoOf(conversation, user.id)} />
                <span className="summary">
                  <strong>{title}</strong>
                  <small>{previewOf(chat, user.id)}</small>
                </span>
                <span className="aside">
                  {last && <time dateTime={last.createdAt}>{formatShort(last.createdAt)}</time>}
                  {unread > 0 && (
                    <span className="unread">
                      {formatCount(unread)}
                      <span className="visually-hidden"> belum dibaca</span>
                    </span>
                  )}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      {chats?.length === 0 && (
        <p className="empty">Belum ada chat. Mulai dengan nomor HP temanmu.</p>
      )}
      <footer className="bar">
        <a className="button" href={paths.new}>
          Chat baru
        </a>
      </footer>
    </nav>
  );
}
