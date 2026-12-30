import { type LocalMessage, unpackText } from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { formatShort } from "./dates.ts";
import { Logo } from "./Page.tsx";
import { Avatar, titleOf } from "./people.tsx";
import { paths } from "./route.ts";
import type { WebStore } from "./store.ts";

interface ChatListProps {
  store: WebStore;
  user: User;
  selectedId: string | undefined;
  online: boolean;
}

function preview(message: LocalMessage | undefined, ownId: string) {
  if (!message) return "Belum ada pesan";
  if (message.status === "failed") return "Gagal terkirim";
  const text = unpackText(message.payload) ?? "Pesan";
  return message.senderId === ownId ? `Kamu: ${text}` : text;
}

export function ChatList({ store, user, selectedId, online }: ChatListProps) {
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
      <ul className="chats">
        {chats?.map(({ conversation, last }) => {
          const title = titleOf(conversation, user.id);
          return (
            <li key={conversation.id}>
              <a
                href={paths.chat(conversation.id)}
                aria-current={conversation.id === selectedId ? "page" : undefined}
              >
                <Avatar name={title} />
                <span className="summary">
                  <strong>{title}</strong>
                  <small>{preview(last, user.id)}</small>
                </span>
                {last && <time dateTime={last.createdAt}>{formatShort(last.createdAt)}</time>}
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
