import { type Photo, photoBox, previewUrl, type Transfers } from "@chatara/client-core";
import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useRef, useState } from "react";
import type { StoredFiles } from "./store.ts";
import { useBlobUrl } from "./useBlobUrl.ts";

interface PhotoMessageProps {
  photo: Photo;
  files: StoredFiles;
  transfers: Transfers;
}

/** Foto di dalam chat. Diunduh begitu terlihat, dan sebelum itu tampil gambar kecilnya. */
export function PhotoMessage({ photo, files, transfers }: PhotoMessageProps) {
  const { id, mime } = photo;
  const box = useRef<HTMLButtonElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  // `null` berarti belum ada di browser ini, dan `undefined` berarti belum dicek.
  const blob = useLiveQuery(async () => (await files.get(id)) ?? null, [files, id]);
  const url = useBlobUrl(blob ?? undefined, mime);
  const isMissing = blob === null;

  const download = useCallback(() => {
    setFailed(false);
    transfers.download(id).catch(() => setFailed(true));
  }, [transfers, id]);

  useEffect(() => {
    if (!isMissing || !box.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      download();
    });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [isMissing, download]);

  return (
    <>
      <button
        type="button"
        className="photo"
        ref={box}
        style={photoBox(photo)}
        aria-label={failed ? "Foto gagal dimuat. Coba lagi" : "Buka foto"}
        onClick={() => (url ? viewer.current?.showModal() : download())}
      >
        <img src={url ?? previewUrl(photo)} alt="" />
        {failed && <span>Gagal dimuat. Coba lagi</span>}
      </button>
      {url && (
        <dialog className="viewer" ref={viewer} aria-label="Foto">
          <form method="dialog">
            <a className="link" href={url} download={`chatara-${id.slice(-8)}.${extensions[mime]}`}>
              Simpan
            </a>
            <button type="submit" className="link">
              Tutup
            </button>
          </form>
          <img src={url} alt="Foto dari chat" />
        </dialog>
      )}
    </>
  );
}

const extensions: Record<Photo["mime"], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
