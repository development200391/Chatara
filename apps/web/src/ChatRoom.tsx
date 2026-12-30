import { type ChatClient, type LocalMessage, TEXT_MAX, unpackText } from "@chatara/client-core";
import { formatPhone, type User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { Fragment, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { formatDay, formatTime } from "./dates.ts";
import { focusOnMount } from "./Field.tsx";
import { Avatar, partnerOf, titleOf } from "./people.tsx";
import { paths } from "./route.ts";
import type { WebStore } from "./store.ts";

const PAGE_SIZE = 50;

interface ChatRoomProps {
  id: string;
  client: ChatClient;
  store: WebStore;
  user: User;
}

export function ChatRoom({ id, client, store, user }: ChatRoomProps) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const scroller = useRef<HTMLDivElement>(null);

  // `null` kalau percakapannya tidak ada di perangkat ini.
  const conversation = useLiveQuery(
    async () => (await store.getConversation(id)) ?? null,
    [store, id],
  );
  // `limit` ikut disimpan, karena hasil yang lama masih dipakai selama yang baru diambil.
  const shown = useLiveQuery(
    async () => ({ limit, messages: await store.listMessages(id, limit) }),
    [store, id, limit],
  );

  const loadOlder = useCallback(async () => {
    await client.loadOlder(id);
    setLimit((value) => value + PAGE_SIZE);
  }, [client, id]);

  if (conversation === null) {
    return (
      <div className="empty">
        <p>Chat ini belum ada di perangkat ini.</p>
        <a className="link" href={paths.list}>
          Kembali ke daftar chat
        </a>
      </div>
    );
  }
  if (!conversation || !shown) return null;

  const { messages } = shown;
  const title = titleOf(conversation, user.id);
  const partner = partnerOf(conversation, user.id);
  const sentCount = messages.filter((message) => message.status === "sent").length;

  return (
    <section className="room" aria-label={`Chat dengan ${title}`}>
      <header className="bar">
        <a className="link only-narrow" href={paths.list}>
          Kembali
        </a>
        <Avatar name={title} />
        <span className="summary">
          <strong>{title}</strong>
          {partner?.name && <small>{formatPhone(partner.phone)}</small>}
        </span>
      </header>

      <div className="scroller" ref={scroller}>
        <div className="messages" role="log">
          {(conversation.hasOlder || sentCount === shown.limit) && (
            <OlderButton key={sentCount} onLoad={loadOlder} />
          )}
          {messages.map((message, index) => {
            const day = formatDay(message.createdAt);
            const previous = messages[index - 1];
            return (
              <Fragment key={message.id}>
                {(!previous || formatDay(previous.createdAt) !== day) && (
                  <p className="day">{day}</p>
                )}
                <MessageBubble
                  message={message}
                  own={message.senderId === user.id}
                  onResend={() => client.resend(message.id)}
                />
              </Fragment>
            );
          })}
        </div>
      </div>

      <Composer
        title={title}
        onSend={async (text) => {
          await client.send(id, text);
          scroller.current?.scrollTo({ top: 0 });
        }}
      />
    </section>
  );
}

/** Memuat sendiri begitu terlihat. Tombolnya tetap bisa ditekan kalau pemuatan gagal. */
function OlderButton({ onLoad }: { onLoad: () => Promise<void> }) {
  const button = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    onLoad().catch(() => setFailed(true));
  }, [onLoad]);

  useEffect(() => {
    if (!button.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) load();
    });
    observer.observe(button.current);
    return () => observer.disconnect();
  }, [load]);

  return (
    <button type="button" className="link older" ref={button} onClick={load}>
      {failed ? "Gagal memuat pesan lama. Coba lagi" : "Memuat pesan lama"}
    </button>
  );
}

interface MessageBubbleProps {
  message: LocalMessage;
  own: boolean;
  onResend: () => void;
}

function MessageBubble({ message, own, onResend }: MessageBubbleProps) {
  const text = message.kind === "text" ? unpackText(message.payload) : undefined;

  return (
    <article className={own ? "message is-own" : "message"}>
      <p className="bubble">{text ?? <em>Pesan ini belum didukung. Muat ulang halamannya.</em>}</p>
      <small>
        <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
        {own && message.status === "sent" && <span title="Terkirim"> ✓</span>}
        {message.status === "pending" && " · Menunggu"}
        {message.status === "failed" && (
          <>
            {" · Gagal terkirim "}
            <button type="button" className="link" onClick={onResend}>
              Kirim ulang
            </button>
          </>
        )}
      </small>
    </article>
  );
}

// Di HP, Enter dipakai untuk baris baru dan pesan dikirim lewat tombol. Kotaknya juga tidak
// langsung dipilih, supaya papan ketik tidak menutupi chat yang baru dibuka.
const hasKeyboard = !window.matchMedia("(pointer: coarse)").matches;

function Composer({ title, onSend }: { title: string; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState("");

  function send() {
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    onSend(trimmed);
  }

  function handleKeyDown(event: KeyboardEvent) {
    // Enter saat memilih huruf di papan ketik Jepang atau Mandarin bukan untuk mengirim.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!hasKeyboard) return;
    event.preventDefault();
    send();
  }

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        ref={hasKeyboard ? focusOnMount : undefined}
        aria-label={`Pesan untuk ${title}`}
        placeholder="Tulis pesan"
        rows={Math.min(6, text.split("\n").length)}
        maxLength={TEXT_MAX}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <button type="submit" className="button">
        Kirim
      </button>
    </form>
  );
}
