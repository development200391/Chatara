import { type DocumentFile, formatSize } from "@chatara/client-core";
import { Icon } from "./Icon.tsx";
import { type FileSource, useFile } from "./useFile.ts";

interface DocumentMessageProps {
  document: DocumentFile;
  source: FileSource;
}

/** File di dalam chat. Sekali tekan untuk mengunduh, lalu langsung disimpan. */
export function DocumentMessage({ document: file, source }: DocumentMessageProps) {
  const { isMissing, progress, failed, download, cancel } = useFile(file, source);
  const isLoading = isMissing && progress !== undefined;

  async function handleClick() {
    if (isLoading) return cancel();
    if (isMissing && !(await download())) return;
    const blob = await source.files.get(file.id);
    if (blob) save(blob, file.name);
  }

  const size = formatSize(file.size);
  return (
    <button
      type="button"
      className="bubble document"
      title={isLoading ? "Batalkan unduhan" : `Simpan ${file.name}`}
      onClick={handleClick}
    >
      <Icon name="file" />
      <span>
        <strong>{file.name}</strong>
        <small>
          {failed ? "Gagal diunduh. Coba lagi" : isLoading ? `Mengunduh ${progress}%` : size}
        </small>
      </span>
    </button>
  );
}

/** Jenisnya sengaja dikosongkan, supaya browser selalu menyimpan dan tidak membukanya. */
function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob.slice(0, blob.size, "application/octet-stream"));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
