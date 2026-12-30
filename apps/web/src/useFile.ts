import type { Transfers } from "@chatara/client-core";
import { useDownload } from "@chatara/client-core/react";
import { useLiveQuery } from "dexie-react-hooks";
import { type RefObject, useEffect } from "react";
import type { StoredFiles } from "./store.ts";
import { useBlobUrl } from "./useBlobUrl.ts";

export interface FileSource {
  files: StoredFiles;
  transfers: Transfers;
}

/** File di browser ini, dan cara mengunduhnya kalau belum ada. */
export function useFile(
  file: { id: string; size: number; mime?: string },
  { files, transfers }: FileSource,
) {
  const { id, mime } = file;
  // `null` berarti belum ada di browser ini, dan `undefined` berarti belum dicek.
  const blob = useLiveQuery(async () => (await files.get(id)) ?? null, [files, id]);
  const url = useBlobUrl(blob ?? undefined, mime);
  return { ...useDownload(transfers, file), url, isMissing: blob === null };
}

/** Mengunduh begitu terlihat di layar, jadi foto lama tidak terunduh kalau tidak dibuka. */
export function useDownloadOnView(
  element: RefObject<HTMLElement | null>,
  { isMissing, download }: { isMissing: boolean; download: () => void },
) {
  useEffect(() => {
    if (!isMissing || !element.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      download();
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element, isMissing, download]);
}
