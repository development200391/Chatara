import {
  type Attachment,
  type ChatClient,
  currentMembers,
  describeEvent,
  formatDay,
  formatTime,
  type LocalMessage,
  type Progress,
  partnerOf,
  photoOf,
  progressOf,
  readRoom,
  roleOf,
  senderNameOf,
  type Transfers,
  titleOf,
  unpackFile,
  unpackText,
} from "@chatara/client-core";
import { useActivity, useProgress } from "@chatara/client-core/react";
import { formatPhone, type User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar.tsx";
import { Composer } from "./Composer.tsx";
import { DocumentMessage } from "./DocumentMessage.tsx";
import { MissingChat } from "./MissingChat.tsx";
import { PhotoMessage, VideoMessage } from "./PictureMessage.tsx";
import { closeNotifications } from "./push.ts";
import { paths } from "./route.ts";
import type { WebStore } from "./store.ts";
import { Ticks } from "./Ticks.tsx";
import { useVisible } from "./useVisible.ts";
import { VoiceMessage } from "./VoiceMessage.tsx";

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

  // Hasil yang lama masih dipakai selama yang baru diambil, jadi batasnya dibaca dari hasilnya.
  const room = useLiveQuery(() => readRoom(store, id, limit), [store, id, limit]);
  const { limit: shownLimit = limit, hasMoreHere = false } = room ?? {};

  const loadOlder = useCallback(async () => {
    // Yang sudah ada di perangkat ini tidak perlu jaringan.
    if (!hasMoreHere) await client.loadOlder(id);
    setLimit(shownLimit + PAGE_SIZE);
  }, [client, id, hasMoreHere, shownLimit]);

  const isVisible = useVisible();
  useEffect(() => {
    if (isVisible) closeNotifications(id).catch(() => {});
  }, [id, isVisible]);

  const syncedSeq = room?.conversation?.syncedSeq ?? 0;
  useEffect(() => {
    // `syncedSeq` naik setiap ada pesan baru.
    if (isVisible && syncedSeq > 0) client.markRead(id).catch(() => {});
  }, [client, id, isVisible, syncedSeq]);

  const activity = useActivity({
    activity: client.activity,
    conversation: room?.conversation,
    ownId: user.id,
    isShown: true,
  });

  if (!room) return null;
  const { conversation, messages } = room;
  if (!conversation) return <MissingChat />;

  const isGroup = conversation.type === "group";
  const hasLeft = roleOf(conversation, user.id) === "left";
  const title = titleOf(conversation, user.id);
  const partner = partnerOf(conversation, user.id);
  const memberCount = hasLeft
    ? "Bukan anggota lagi"
    : `${currentMembers(conversation).length} anggota`;
  const phone = partner?.name && formatPhone(partner.phone);
  const detail = activity ?? (isGroup ? memberCount : phone);
  const sentCount = messages.filter((message) => message.status === "sent").length;

  return (
    <section className="room" aria-label={`Chat dengan ${title}`}>
      <header className="bar">
        <a className="link only-narrow" href={paths.list}>
          Kembali
        </a>
        <Avatar name={title} photo={photoOf(conversation, user.id)} />
        {isGroup ? (
          <a className="summary" href={paths.group(id)}>
            <strong>{title}</strong>
            <small>{detail}</small>
          </a>
        ) : (
          <span className="summary">
            <strong>{title}</strong>
            {detail && <small>{detail}</small>}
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
                    client={client}
                    progress={own ? progressOf(message, conversation, user.id) : undefined}
                    sender={
                      isGroup && !own && isNewSender
                        ? senderNameOf(conversation, message.senderId)
                        : undefined
                    }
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
          onTyping={() => client.activity.reportTyping(id)}
          onSend={async (text, files) => {
            for (const { attachment, blob } of files) {
              await store.files.save(attachment.id, blob);
              await client.sendFile(id, attachment);
            }
            if (text) await client.send(id, text);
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
  client: ChatClient;
  /** Hanya untuk pesan sendiri. */
  progress: Progress | undefined;
  /** Nama pengirim, hanya di grup. */
  sender: string | undefined;
}

function MessageBubble({ message, client, progress, sender }: MessageBubbleProps) {
  const text = message.kind === "text" ? unpackText(message.payload) : undefined;
  const file = unpackFile(message);

  return (
    <article className={progress ? "message is-own" : "message"}>
      {sender && <strong>{sender}</strong>}
      {file ? (
        <FileContent file={file} />
      ) : (
        <p className="bubble">
          {text ?? <em>Pesan ini belum didukung. Muat ulang halamannya.</em>}
        </p>
      )}
      <small>
        <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
        {progress && <Ticks progress={progress} />}
        {message.status === "pending" && " · Menunggu"}
        {message.status === "uploading" && file && (
          <>
            <UploadProgress transfers={client.transfers} fileId={file.id} />{" "}
            <button type="button" className="link" onClick={() => client.discard(message)}>
              Batal
            </button>
          </>
        )}
        {message.status === "failed" && (
          <>
            {" · Gagal terkirim "}
            <button type="button" className="link" onClick={() => client.resend(message)}>
              Kirim ulang
            </button>{" "}
            <button type="button" className="link" onClick={() => client.discard(message)}>
              Hapus
            </button>
          </>
        )}
      </small>
    </article>
  );
}

function FileContent({ file }: { file: Attachment }) {
  switch (file.kind) {
    case "image":
      return <PhotoMessage photo={file} />;
    case "video":
      return <VideoMessage video={file} />;
    case "voice":
      return <VoiceMessage voice={file} />;
    case "file":
      return <DocumentMessage document={file} />;
  }
}

function UploadProgress({ transfers, fileId }: { transfers: Transfers; fileId: string }) {
  const progress = useProgress(transfers, fileId);
  return progress === undefined ? " · Menunggu" : ` · Mengunggah ${progress}%`;
}
