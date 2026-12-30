import {
  BATCH_MAX,
  createId,
  formatDuration,
  formatSize,
  messageOf,
  previewUrl,
  type Quote,
} from "@chatara/client-core";
import { type ChangeEvent, type ClipboardEvent, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";
import { hasKeyboard, MessageInput } from "./MessageInput.tsx";
import { isMedia, type Prepared, prepareDocument, prepareMedia } from "./prepare.ts";
import { QuoteText } from "./QuoteText.tsx";
import { canRecord, type Recording } from "./recorder.ts";
import { useBlobUrl } from "./useBlobUrl.ts";
import { useFileDrop } from "./useFileDrop.ts";
import { VoiceRecorder } from "./VoiceRecorder.tsx";

interface ComposerProps {
  title: string;
  /** Digantikan `EditBox`. Yang sudah ditulis tidak boleh hilang, jadi hanya disembunyikan. */
  isHidden: boolean;
  /** Pesan yang sedang dibalas. */
  reply: (Quote & { id: string }) | undefined;
  onCancelReply: () => void;
  onTyping: () => void;
  /** `text` boleh kosong kalau ada filenya. */
  onSend: (text: string, files: Prepared[]) => Promise<void>;
}

export function Composer({
  title,
  isHidden,
  reply,
  onCancelReply,
  onTyping,
  onSend,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [isChoosing, setIsChoosing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const media = useRef<HTMLInputElement>(null);
  const documents = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const { items, busy, error, setError, add, remove, clear } = useTray();

  const trimmed = text.trim();
  const isEmpty = !trimmed && items.length === 0 && !busy;

  const replyId = reply?.id;
  useEffect(() => {
    if (!isHidden && (hasKeyboard || replyId)) input.current?.focus();
  }, [isHidden, replyId]);

  async function deliver(message: string, files: Prepared[]) {
    try {
      await onSend(message, files);
    } catch {
      // Hampir selalu karena tempat penyimpanan browser sudah penuh.
      setError("Pesannya tidak bisa disimpan di browser ini. Cek sisa penyimpanannya.");
    }
  }

  function send() {
    if (busy || isEmpty) return;
    setText("");
    setIsChoosing(false);
    clear();
    return deliver(trimmed, items);
  }

  function sendVoice({ blob, mime, duration }: Recording) {
    setIsRecording(false);
    const voice = { kind: "voice", id: createId(), size: blob.size, mime, duration } as const;
    return deliver("", [{ attachment: voice, blob }]);
  }

  function handlePick({ target }: ChangeEvent<HTMLInputElement>) {
    setIsChoosing(false);
    add([...(target.files ?? [])], target === media.current ? prepareMedia : prepareDocument);
    // Supaya file yang sama bisa dipilih lagi setelah dihapus.
    target.value = "";
  }

  const addAny = (files: File[]) =>
    add(files, (file) => (isMedia(file) ? prepareMedia(file) : prepareDocument(file)));
  const isDragging = useFileDrop(addAny);

  function handlePaste(event: ClipboardEvent) {
    const files = [...event.clipboardData.files];
    if (files.length === 0) return;
    event.preventDefault();
    addAny(files);
  }

  const quote = reply && (
    <div className="replying">
      <QuoteText {...reply} />
      <button
        type="button"
        className="round is-plain"
        aria-label="Batal membalas"
        title="Batal membalas"
        onClick={onCancelReply}
      >
        ×
      </button>
    </div>
  );

  if (isRecording) {
    return <VoiceRecorder onSend={sendVoice} onClose={() => setIsRecording(false)} />;
  }

  return (
    <form
      className="composer"
      hidden={isHidden}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {isDragging && <p className="drop">Lepaskan untuk mengirim ke {title}</p>}
      {quote}
      {isChoosing && (
        <div className="choices">
          <button
            type="button"
            className="button button-quiet"
            onClick={() => media.current?.click()}
          >
            Foto dan video
          </button>
          <button
            type="button"
            className="button button-quiet"
            onClick={() => documents.current?.click()}
          >
            File
          </button>
        </div>
      )}
      {(items.length > 0 || busy || error) && (
        <div className="tray">
          {items.map((prepared) => (
            <TrayItem
              key={prepared.attachment.id}
              prepared={prepared}
              onRemove={() => remove(prepared)}
            />
          ))}
          {busy && <small role="status">Menyiapkan</small>}
          {error && (
            <small className="is-error" role="alert">
              {error}
            </small>
          )}
        </div>
      )}
      <button
        type="button"
        className="round is-plain"
        aria-label="Kirim foto, video, atau file"
        title="Kirim foto, video, atau file"
        aria-expanded={isChoosing}
        onClick={() => setIsChoosing(!isChoosing)}
      >
        <Icon name="add" />
      </button>
      <input
        ref={media}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        onChange={handlePick}
      />
      <input ref={documents} type="file" multiple hidden onChange={handlePick} />
      <MessageInput
        ref={input}
        label={`Pesan untuk ${title}`}
        value={text}
        onChange={(value) => {
          setText(value);
          if (value) onTyping();
        }}
        onEnter={send}
        onEscape={onCancelReply}
        onPaste={handlePaste}
      />
      {isEmpty && canRecord ? (
        <button
          type="button"
          className="round"
          aria-label="Rekam pesan suara"
          title="Rekam pesan suara"
          onClick={() => setIsRecording(true)}
        >
          <Icon name="microphone" />
        </button>
      ) : (
        <button type="submit" className="button" disabled={busy}>
          Kirim
        </button>
      )}
    </form>
  );
}

/** Yang sudah dipilih dan belum dikirim. */
function useTray() {
  const [items, setItems] = useState<Prepared[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function add(files: File[], prepare: (file: File) => Prepared | Promise<Prepared>) {
    if (files.length === 0 || busy) return;
    setBusy(true);
    setError(undefined);
    const free = BATCH_MAX - items.length;
    const errors = files.length > free ? [`Maksimal ${BATCH_MAX} sekali kirim.`] : [];
    // Satu per satu, karena foto dari kamera butuh banyak memori saat dibuka.
    for (const file of files.slice(0, free)) {
      try {
        const prepared = await prepare(file);
        setItems((all) => [...all, prepared]);
      } catch (reason) {
        errors.push(messageOf(reason));
      }
    }
    setError(errors.join(" "));
    setBusy(false);
  }

  return {
    items,
    busy,
    error,
    setError,
    add,
    remove: (prepared: Prepared) => setItems((all) => all.filter((one) => one !== prepared)),
    clear() {
      setItems([]);
      setError(undefined);
    },
  };
}

function TrayItem({ prepared, onRemove }: { prepared: Prepared; onRemove: () => void }) {
  const { attachment, blob } = prepared;
  const photoUrl = useBlobUrl(attachment.kind === "image" ? blob : undefined);
  return (
    <div className="tray-item">
      {attachment.kind === "file" ? (
        <p>
          <strong>{attachment.name}</strong>
          <small>{formatSize(attachment.size)}</small>
        </p>
      ) : (
        <img
          src={attachment.kind === "video" ? previewUrl(attachment) : photoUrl}
          alt={attachment.kind === "video" ? "Video" : "Foto"}
        />
      )}
      {attachment.kind === "video" && attachment.duration > 0 && (
        <small className="detail">{formatDuration(attachment.duration)}</small>
      )}
      <button type="button" aria-label="Hapus" title="Hapus" onClick={onRemove}>
        ×
      </button>
    </div>
  );
}
