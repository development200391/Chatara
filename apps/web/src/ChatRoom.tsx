import {
  type ChatClient,
  currentMembers,
  describeEvent,
  formatDay,
  formatTime,
  type LocalMessage,
  type LocalStore,
  partnerOf,
  readRoom,
  roleOf,
  senderNameOf,
  TEXT_MAX,
  titleOf,
  unpackText,
} from "@chatara/client-core";
import { formatPhone, type User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { Fragment, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar.tsx";
import { focusOnMount } from "./Field.tsx";
import { MissingChat } from "./MissingChat.tsx";
import { closeNotifications } from "./push.ts";
import { paths } from "./route.ts";

const PAGE_SIZE = 50;

interface ChatRoomProps {
  id: string;
  client: ChatClient;
  store: LocalStore;
  user: User;
}

export function ChatRoom({ id, client, store, user }: ChatRoomProps) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const scroller = useRef<HTMLDivElement>(null);

  // Hasil yang lama masih dipakai selama yang baru diambil, jadi batasnya dibaca dari hasilnya.
  const room = useLiveQuery(() => readRoom(store, id, limit), [store, id, limit]);
  const { limit: shownLimit = limit, hasMoreHere = false } = room ?? {};

  const loadOlder = useCallback(async () => {
    // Yang sudah ada di perangkat ini tidak perlu jaringan.
    if (!hasMoreHere) await client.loadOlder(id);
    setLimit(shownLimit + PAGE_SIZE);
  }, [client, id, hasMoreHere, shownLimit]);

  useEffect(() => {
    const close = () => {
      if (document.visibilityState === "visible") closeNotifications(id).catch(() => {});
    };
    close();
    document.addEventListener("visibilitychange", close);
    return () => document.removeEventListener("visibilitychange", close);
  }, [id]);

  if (!room) return null;
  const { conversation, messages } = room;
  if (!conversation) return <MissingChat />;

  const isGroup = conversation.type === "group";
  const hasLeft = roleOf(conversation, user.id) === "left";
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
        {isGroup ? (
          <a className="summary" href={paths.group(id)}>
            <strong>{title}</strong>
            <small>
              {hasLeft ? "Bukan anggota lagi" : `${currentMembers(conversation).length} anggota`}
            </small>
          </a>
        ) : (
          <span className="summary">
            <strong>{title}</strong>
            {partner?.name && <small>{formatPhone(partner.phone)}</small>}
          </span>
        )}
      </header>

      <div className="scroller" ref={scroller}>
        <div className="messages" role="log">
          {(conversation.hasOlder || hasMoreHere) && (
            <OlderButton key={sentCount} onLoad={loadOlder} />
          )}
          {messages.map((message, index) => {
            const day = formatDay(message.createdAt);
            const previous = messages[index - 1];
            const isNewDay = !previous || formatDay(previous.createdAt) !== day;
            const own = message.senderId === user.id;
            // Pesan beruntun dari orang yang sama cukup diberi nama sekali.
            const isNewSender =
              isNewDay || previous.senderId !== message.senderId || previous.kind === "system";
            return (
              <Fragment key={message.id}>
                {isNewDay && <p className="day">{day}</p>}
                {message.kind === "system" ? (
                  <p className="event">{describeEvent(message, conversation, user.id)}</p>
                ) : (
                  <MessageBubble
                    message={message}
                    own={own}
                    sender={
                      isGroup && !own && isNewSender
                        ? senderNameOf(conversation, message.senderId)
                        : undefined
                    }
                    onResend={() => client.resend(message.id)}
                  />
                )}
              </Fragment>
            );
          })}
        </div>
      </div>

      {hasLeft ? (
        <p className="composer">Kamu sudah bukan anggota grup ini.</p>
      ) : (
        <Composer
          title={title}
          onSend={async (text) => {
            await client.send(id, text);
            scroller.current?.scrollTo({ top: 0 });
          }}
        />
      )}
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
  /** Nama pengirim, hanya di grup. */
  sender: string | undefined;
  onResend: () => void;
}

function MessageBubble({ message, own, sender, onResend }: MessageBubbleProps) {
  const text = message.kind === "text" ? unpackText(message.payload) : undefined;

  return (
    <article className={own ? "message is-own" : "message"}>
      {sender && <strong>{sender}</strong>}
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
