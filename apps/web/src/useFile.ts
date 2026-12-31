import type { TransferFile, Transfers } from "@chatara/client-core";
import { useDownload } from "@chatara/client-core/react";
import { useLiveQuery } from "dexie-react-hooks";
import { createContext, type RefObject, useContext, useEffect } from "react";
import type { StoredFiles } from "./store.ts";
import { useBlobUrl } from "./useBlobUrl.ts";

interface FileSource {
  files: StoredFiles;
  photos: StoredFiles;
  transfers: Transfers;
  online: boolean;
}

/** Diisi `ChatApp`, karena foto dan file tampil di banyak halaman. */
export const FileSourceContext = createContext<FileSource | undefined>(undefined);

export function useFileSource(): FileSource {
  const source = useContext(FileSourceContext);
  if (!source) throw new Error("useFileSource dipakai di luar ChatApp");
  return source;
}

/** File di browser ini, dan cara mengunduhnya kalau belum ada. */
export function useFile(file: TransferFile & { mime?: string }) {
  const { id, mime, secret } = file;
  const { files, photos, transfers } = useFileSource();
  const folder = secret ? files : photos;
  // `null` berarti belum ada di browser ini, dan `undefined` berarti belum dicek.
  const blob = useLiveQuery(async () => (await folder.get(id)) ?? null, [folder, id]);
  const url = useBlobUrl(blob ?? undefined, mime);
  return { ...useDownload(transfers, file), url, isMissing: blob === null };
}

/**
 * Mengunduh begitu terlihat di layar, jadi foto lama tidak terunduh kalau tidak dibuka. Yang
 * gagal dicoba lagi setelah tersambung kembali.
 */
export function useDownloadOnView(
  element: RefObject<HTMLElement | null>,
  { isMissing, download }: { isMissing: boolean; download: () => void },
) {
  const { online } = useFileSource();

  useEffect(() => {
    if (!isMissing || !online || !element.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      download();
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element, isMissing, online, download]);
}
