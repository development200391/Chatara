import type { Transfers } from "@chatara/client-core";
import { useDownload } from "@chatara/client-core/react";
import { useCallback, useEffect, useState } from "react";
import type { LocalFiles } from "./files.ts";

export interface FileSource {
  files: LocalFiles;
  transfers: Transfers;
}

interface FileOptions extends FileSource {
  /** Langsung diunduh begitu tampil. Untuk yang kecil saja. */
  isAutomatic?: boolean;
}

/** File di HP ini, dan cara mengunduhnya kalau belum ada. */
export function useFile(
  file: { id: string; size: number },
  { files, transfers, isAutomatic = false }: FileOptions,
) {
  const { id } = file;
  const [local, setLocal] = useState(() => files.find(id));
  const { download: start, ...state } = useDownload(transfers, file);

  const download = useCallback(async () => {
    if (await start()) setLocal(files.find(id));
  }, [start, files, id]);

  useEffect(() => {
    if (isAutomatic && !local) download();
  }, [isAutomatic, local, download]);

  return { ...state, local, download, isLoading: !local && state.progress !== undefined };
}
