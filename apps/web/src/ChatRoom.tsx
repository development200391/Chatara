import {
  type Attachment,
  acceptChangedPeople,
  actionLabels,
  actionsFor,
  type ChatClient,
  callNames,
  callRecordOf,
  closedNoteOf,
  currentMembers,
  describeChangedKeys,
  describeDetails,
  describeEvent,
  describeMissing,
  describeUnannounced,
  formatDay,
  formatTime,
  isDeleted,
  type LocalMessage,
  type MessageAction,
  type Progress,
  partnerOf,
  phoneOf,
  photoOf,
  progressOf,
  type Quote,
  quoteOf,
  readRoom,
  roleOf,
  senderNameOf,
  type Transfers,
  titleOf,
  unpackFile,
  unpackText,
} from "@chatara/client-core";
import { useActivity, useBlock, useProgress } from "@chatara/client-core/react";
import type { User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar.tsx";
import { api } from "./api.ts";
import { CallButtons } from "./CallLayer.tsx";
import { Composer } from "./Composer.tsx";
import { DocumentMessage } from "./DocumentMessage.tsx";
import { EditBox } from "./EditBox.tsx";
import { Icon } from "./Icon.tsx";
import { MissingChat } from "./MissingChat.tsx";
import { PhotoMessage, VideoMessage } from "./PictureMessage.tsx";
import { closeNotifications } from "./push.ts";
import { QuoteText } from "./QuoteText.tsx";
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
  /** Pesan yang tombol-tombolnya sedang terbuka. */
  const [openId, setOpenId] = useState<string>();
  /** Pesan yang sedang dibalas atau diedit. */
  const [draft, setDraft] = useState<{ action: "reply" | "edit"; id: string }>();
  const scroller = useRef<HTMLDivElement>(null);
  const [jumpId, setJumpId] = useState<string>();

  // Hasil yang lama masih dipakai selama yang baru diambil, jadi batasnya dibaca dari hasilnya.
  const room = useLiveQuery(() => readRoom(store, id, limit), [store, id, limit]);
  const { limit: shownLimit = limit, hasMoreHere = false } = room ?? {};

  const loadOlder = useCallback(async () => {
    // Yang sudah ada di perangkat ini tidak perlu jaringan.
    if (!hasMoreHere) await client.loadOlder(id);
    setLimit(shownLimit + PAGE_SIZE);
  }, [client, id, hasMoreHere, shownLimit]);

  useEffect(() => {
    // Pesannya bisa baru tampil setelah `limit` dinaikkan.
    const message = room && jumpId && document.getElementById(jumpId);
    if (!message) return;
    message.scrollIntoView({ block: "center" });
    message.animate([{ background: "var(--kunyit)" }, {}], 1200);
    setJumpId(undefined);
  }, [room, jumpId]);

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
  const { conversation, messages, targets, changedIds, unannouncedIds } = room;
  if (!conversation) return <MissingChat />;

  const isGroup = conversation.type === "group";
  const hasLeft = roleOf(conversation, user.id) === "left";
  const closedNote = closedNoteOf(conversation, user.id);
  const isClosed = closedNote !== undefined || conversation.isBlocked;
  const title = titleOf(conversation, user.id);
  const partner = partnerOf(conversation, user.id);
  const memberCount = hasLeft
    ? "Bukan anggota lagi"
    : `${currentMembers(conversation).length} anggota`;
  const phone = partner?.name && phoneOf(partner);
  const detail = activity ?? (isGroup ? memberCount : phone);
  const sentCount = messages.filter((message) => message.status === "sent").length;
  // Bisa saja dihapus selama ditulis.
  const target = draft && messages.find((one) => one.id === draft.id && !isDeleted(one));
  const isEditing = target !== undefined && draft?.action === "edit";
  const reply = target && !isEditing ? target : undefined;
  const closeDraft = () => setDraft(undefined);

  function act(action: MessageAction, message: LocalMessage) {
    setOpenId(undefined);
    if (action !== "delete") return setDraft({ action, id: message.id });
    if (confirm("Hapus pesan ini untuk semua orang?")) client.remove(message);
  }

  /** Yang dibalas bisa lebih lama dari yang sedang ditampilkan. */
  function showTarget({ id, seq = 0 }: LocalMessage) {
    setLimit(Math.max(shownLimit, syncedSeq - seq + 1));
    setJumpId(id);
  }

  return (
    <section className="room" aria-label={`Chat dengan ${title}`}>
      <header className="bar">
        <a className="link only-narrow" href={paths.list}>
          Kembali
        </a>
        <Avatar name={title} photo={photoOf(conversation, user.id)} />
        <a className="summary" href={isGroup ? paths.group(id) : paths.contact(id)}>
          <strong>{title}</strong>
          {detail && <small>{detail}</small>}
        </a>
        {partner && !isClosed && <CallButtons calls={client.calls} conversationId={id} />}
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
                ) : message.kind === "call" ? (
                  <CallMessage
                    message={message}
                    client={client}
                    ownId={user.id}
                    canCall={!isClosed}
                  />
                ) : (
                  <MessageBubble
                    message={message}
                    client={client}
                    quote={
                      message.targetId
                        ? quoteOf(targets.get(message.targetId), conversation, user.id)
                        : undefined
                    }
                    onQuoteClick={() => {
                      const quoted = targets.get(message.targetId ?? "");
                      if (quoted) showTarget(quoted);
                    }}
                    actions={isClosed ? [] : actionsFor(message, user.id)}
                    isOpen={message.id === openId}
                    onToggle={() => setOpenId(message.id === openId ? undefined : message.id)}
                    onAction={(action) => act(action, message)}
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

      {changedIds.length > 0 && (
        <section className="banner" aria-label="Kode keamanan">
          <p>{describeChangedKeys(conversation, changedIds)}</p>
          {partner && (
            <a className="link" href={paths.contact(id)}>
              Lihat kode
            </a>
          )}
          <button
            type="button"
            className="link"
            onClick={() => acceptChangedPeople(store.keys, changedIds)}
          >
            Mengerti
          </button>
        </section>
      )}
      {unannouncedIds.length > 0 && (
        <section className="banner" aria-label="Anggota tidak dikenal">
          <p>{describeUnannounced(conversation, unannouncedIds, user.id)}</p>
          <a className="link" href={paths.group(id)}>
            Lihat anggota
          </a>
          <button
            type="button"
            className="link"
            onClick={() => client.acceptMembers(id, unannouncedIds)}
          >
            Mengerti
          </button>
        </section>
      )}
      {closedNote ? (
        <p className="composer is-closed">{closedNote}</p>
      ) : partner && conversation.isBlocked ? (
        <BlockedBar name={title} userId={partner.id} client={client} />
      ) : (
        <>
          <Composer
            title={title}
            isHidden={isEditing}
            reply={reply && { id: reply.id, ...quoteOf(reply, conversation, user.id) }}
            onCancelReply={closeDraft}
            onTyping={() => client.activity.reportTyping(id)}
            onSend={async (text, files) => {
              // Kalau yang dikirim beberapa sekaligus, hanya yang pertama yang membalas.
              let targetId = reply?.id;
              closeDraft();
              for (const { attachment, blob } of files) {
                await store.files.save(attachment.id, blob);
                await client.sendFile(id, attachment, targetId);
                targetId = undefined;
              }
              if (text) await client.send(id, text, targetId);
              scroller.current?.scrollTo({ top: 0 });
            }}
          />
          {isEditing && (
            <EditBox
              key={target.id}
              original={unpackText(target.payload) ?? ""}
              onSave={(text) => client.edit(target, text)}
              onClose={closeDraft}
            />
          )}
        </>
      )}
    </section>
  );
}

/** Menggantikan kotak tulis selama lawan bicaranya diblokir. */
function BlockedBar(props: { name: string; userId: string; client: ChatClient }) {
  const { name, userId, client } = props;
  const { busy, error, setBlocked } = useBlock(api, client);
  return (
    <div className="composer is-closed">
      {error ? (
        <span className="is-error" role="alert">
          {error}
        </span>
      ) : (
        <span>Kamu memblokir {name}.</span>
      )}
      <button
        type="button"
        className="link"
        onClick={() => setBlocked(userId, false)}
        disabled={busy}
      >
        Buka blokir
      </button>
    </div>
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

interface CallMessageProps {
  message: LocalMessage;
  client: ChatClient;
  ownId: string;
  canCall: boolean;
}

/** Catatan panggilan. Menekannya langsung menelepon lagi. */
function CallMessage({ message, client: { calls }, ownId, canCall }: CallMessageProps) {
  const record = callRecordOf(message, ownId);
  const { conversationId, createdAt, senderId } = message;
  const { kind = "voice", text = "Panggilan", isMissed = false } = record ?? {};
  return (
    <article className={senderId === ownId ? "message is-own" : "message"} id={message.id}>
      <button
        type="button"
        className={isMissed ? "bubble document is-missed" : "bubble document"}
        title={`${callNames[kind]} lagi`}
        onClick={() => calls.start(conversationId, kind)}
        disabled={!canCall || !calls.isSupported}
      >
        <Icon name={kind === "video" ? "video" : "phone"} />
        <strong>{text}</strong>
      </button>
      <small>
        <time dateTime={createdAt}>{formatTime(createdAt)}</time>
      </small>
    </article>
  );
}

interface MessageBubbleProps {
  message: LocalMessage;
  client: ChatClient;
  /** Hanya untuk pesan sendiri. */
  progress: Progress | undefined;
  /** Nama pengirim, hanya di grup. */
  sender: string | undefined;
  /** Pesan yang dibalas. */
  quote: Quote | undefined;
  onQuoteClick: () => void;
  actions: MessageAction[];
  isOpen: boolean;
  onToggle: () => void;
  onAction: (action: MessageAction) => void;
}

function MessageBubble({
  message,
  client,
  progress,
  sender,
  quote,
  onQuoteClick,
  actions,
  isOpen,
  onToggle,
  onAction,
}: MessageBubbleProps) {
  const text = message.kind === "text" ? unpackText(message.payload) : undefined;
  const file = unpackFile(message);
  const missing = describeMissing(message);

  // Di sisi yang menghadap ke tengah, supaya jamnya tetap rata dengan pinggir pesan.
  const options = actions.length > 0 && (
    <>
      <button
        type="button"
        className="more"
        aria-label="Pilihan pesan"
        title="Pilihan pesan"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <Icon name="more" />
      </button>
      {isOpen &&
        actions.map((action) => (
          <button
            key={action}
            type="button"
            className="link is-choice"
            onClick={() => onAction(action)}
          >
            {actionLabels[action]}
          </button>
        ))}
    </>
  );

  return (
    <article className={progress ? "message is-own" : "message"} id={message.id}>
      {sender && <strong>{sender}</strong>}
      {quote && !missing && (
        <button
          type="button"
          className="quote-button"
          title="Lihat pesan yang dibalas"
          disabled={!quote.sender}
          onClick={onQuoteClick}
        >
          <QuoteText {...quote} />
        </button>
      )}
      {file ? (
        <FileContent file={file} />
      ) : missing ? (
        <p className="bubble is-missing">{missing}</p>
      ) : (
        <p className="bubble">
          {text ?? <em>Pesan ini belum didukung. Muat ulang halamannya.</em>}
        </p>
      )}
      <small>
        {progress && options}
        <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
        {describeDetails(message).map((detail) => ` · ${detail}`)}
        {progress && !missing && <Ticks progress={progress} />}
        {progress === "pending" && " · Menunggu"}
        {!progress && options}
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
