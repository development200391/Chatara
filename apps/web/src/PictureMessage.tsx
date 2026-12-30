import {
  formatDuration,
  formatSize,
  type Photo,
  pictureBox,
  previewUrl,
  type Video,
} from "@chatara/client-core";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";
import { playOnly } from "./playOnly.ts";
import { type FileSource, useDownloadOnView, useFile } from "./useFile.ts";

/** Foto di dalam chat. Diunduh begitu terlihat, dan sebelum itu tampil gambar kecilnya. */
export function PhotoMessage({ photo, source }: { photo: Photo; source: FileSource }) {
  const box = useRef<HTMLButtonElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const file = useFile(photo, source);
  const { url, failed, download } = file;
  useDownloadOnView(box, file);

  return (
    <>
      <button
        type="button"
        className="picture"
        ref={box}
        style={pictureBox(photo)}
        aria-label={failed ? "Foto gagal dimuat. Coba lagi" : "Buka foto"}
        onClick={() => (url ? viewer.current?.showModal() : download())}
      >
        <img src={url ?? previewUrl(photo)} alt="" />
        {failed && <Failed />}
      </button>
      {url && (
        <Viewer ref={viewer} label="Foto" url={url} fileName={fileNameOf(photo)}>
          <img src={url} alt="Foto dari chat" />
        </Viewer>
      )}
    </>
  );
}

/** Video di dalam chat. Karena bisa besar, baru diunduh setelah ditekan. */
export function VideoMessage({ video, source }: { video: Video; source: FileSource }) {
  const viewer = useRef<HTMLDialogElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const { url, isMissing, progress, failed, download, cancel } = useFile(video, source);
  const isLoading = isMissing && progress !== undefined;

  function handleClick() {
    if (isLoading) cancel();
    else if (isMissing) download();
    else {
      setIsOpen(true);
      viewer.current?.showModal();
    }
  }

  const size = formatSize(video.size);
  const duration = video.duration > 0 ? formatDuration(video.duration) : "Video";
  const label = isLoading
    ? "Batalkan unduhan video"
    : isMissing
      ? `Unduh video, ${size}`
      : `Putar video, ${duration}`;

  return (
    <>
      <button
        type="button"
        className="picture"
        style={pictureBox(video)}
        aria-label={failed ? `Video gagal diunduh. ${label}` : label}
        onClick={handleClick}
      >
        <img src={previewUrl(video)} alt="" />
        <span className="badge">
          {isLoading ? `${progress}%` : <Icon name={isMissing ? "download" : "play"} />}
        </span>
        {failed ? <Failed /> : <span className="detail">{isMissing ? size : duration}</span>}
      </button>
      {url && (
        <Viewer
          ref={viewer}
          label="Video"
          url={url}
          fileName={fileNameOf(video)}
          onClose={() => setIsOpen(false)}
        >
          {/* Dilepas saat ditutup, supaya suaranya ikut berhenti. */}
          {/* biome-ignore lint/a11y/useMediaCaption: video dari pengguna tidak punya teks */}
          {isOpen && <video src={url} controls autoPlay playsInline onPlay={playOnly} />}
        </Viewer>
      )}
    </>
  );
}

const Failed = () => <span className="failed">Gagal dimuat. Coba lagi</span>;

interface ViewerProps {
  ref: RefObject<HTMLDialogElement | null>;
  label: string;
  url: string;
  fileName: string;
  onClose?: () => void;
  children: ReactNode;
}

function Viewer({ ref, label, url, fileName, onClose, children }: ViewerProps) {
  return (
    <dialog className="viewer" ref={ref} aria-label={label} onClose={onClose}>
      <form method="dialog">
        <a className="link" href={url} download={fileName}>
          Simpan
        </a>
        <button type="submit" className="link">
          Tutup
        </button>
      </form>
      {children}
    </dialog>
  );
}

const extensions: Record<(Photo | Video)["mime"], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

const fileNameOf = ({ id, mime }: Photo | Video) => `chatara-${id.slice(-8)}.${extensions[mime]}`;
