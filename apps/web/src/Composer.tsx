import { PHOTO_BATCH_MAX, TEXT_MAX } from "@chatara/client-core";
import { type ChangeEvent, type ClipboardEvent, type KeyboardEvent, useRef, useState } from "react";
import { focusOnMount } from "./Field.tsx";
import { type PreparedPhoto, preparePhoto } from "./photo.ts";
import { useBlobUrl } from "./useBlobUrl.ts";

// Di HP, Enter dipakai untuk baris baru dan pesan dikirim lewat tombol. Kotaknya juga tidak
// langsung dipilih, supaya papan ketik tidak menutupi chat yang baru dibuka.
const hasKeyboard = !window.matchMedia("(pointer: coarse)").matches;

interface ComposerProps {
  title: string;
  /** `text` boleh kosong kalau ada fotonya. */
  onSend: (text: string, photos: PreparedPhoto[]) => Promise<void>;
}

export function Composer({ title, onSend }: ComposerProps) {
  const [text, setText] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const { photos, busy, error, setError, add, remove, clear } = usePhotos();

  async function send() {
    const trimmed = text.trim();
    if (busy || (!trimmed && photos.length === 0)) return;
    setText("");
    clear();
    try {
      await onSend(trimmed, photos);
    } catch {
      // Hampir selalu karena tempat penyimpanan browser sudah penuh.
      setError("Pesannya tidak bisa disimpan di browser ini. Cek sisa penyimpanannya.");
    }
  }

  function handleKeyDown(event: KeyboardEvent) {
    // Enter saat memilih huruf di papan ketik Jepang atau Mandarin bukan untuk mengirim.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!hasKeyboard) return;
    event.preventDefault();
    send();
  }

  function handlePick({ target }: ChangeEvent<HTMLInputElement>) {
    add([...(target.files ?? [])]);
    // Supaya foto yang sama bisa dipilih lagi setelah dihapus.
    target.value = "";
  }

  function handlePaste(event: ClipboardEvent) {
    const images = [...event.clipboardData.files].filter(({ type }) => type.startsWith("image/"));
    if (images.length === 0) return;
    event.preventDefault();
    add(images);
  }

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {(photos.length > 0 || busy || error) && (
        <div className="tray">
          {photos.map((prepared, index) => (
            <TrayPhoto
              key={prepared.photo.id}
              blob={prepared.blob}
              label={`Hapus foto ${index + 1}`}
              onRemove={() => remove(prepared)}
            />
          ))}
          {busy && <small role="status">Menyiapkan foto</small>}
          {error && (
            <small className="is-error" role="alert">
              {error}
            </small>
          )}
        </div>
      )}
      <button
        type="button"
        className="attach"
        aria-label="Kirim foto"
        title="Kirim foto"
        onClick={() => picker.current?.click()}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <input ref={picker} type="file" accept="image/*" multiple hidden onChange={handlePick} />
      <textarea
        ref={hasKeyboard ? focusOnMount : undefined}
        aria-label={`Pesan untuk ${title}`}
        placeholder="Tulis pesan"
        rows={Math.min(6, text.split("\n").length)}
        maxLength={TEXT_MAX}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
      />
      <button type="submit" className="button" disabled={busy}>
        Kirim
      </button>
    </form>
  );
}

/** Foto yang sudah dipilih dan belum dikirim. */
function usePhotos() {
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function add(files: File[]) {
    if (files.length === 0 || busy) return;
    setBusy(true);
    const free = PHOTO_BATCH_MAX - photos.length;
    setError(files.length > free ? `Maksimal ${PHOTO_BATCH_MAX} foto sekali kirim.` : undefined);
    // Satu per satu, karena foto dari kamera butuh banyak memori saat dibuka.
    for (const file of files.slice(0, free)) {
      try {
        const prepared = await preparePhoto(file);
        setPhotos((all) => [...all, prepared]);
      } catch {
        setError(`${file.name} tidak bisa dibuka sebagai foto.`);
      }
    }
    setBusy(false);
  }

  return {
    photos,
    busy,
    error,
    setError,
    add,
    remove: (prepared: PreparedPhoto) => setPhotos((all) => all.filter((one) => one !== prepared)),
    clear() {
      setPhotos([]);
      setError(undefined);
    },
  };
}

interface TrayPhotoProps {
  blob: Blob;
  label: string;
  onRemove: () => void;
}

function TrayPhoto({ blob, label, onRemove }: TrayPhotoProps) {
  const url = useBlobUrl(blob);
  return (
    <button type="button" aria-label={label} title={label} onClick={onRemove}>
      {url && <img src={url} alt="" />}
      <span aria-hidden="true">×</span>
    </button>
  );
}
