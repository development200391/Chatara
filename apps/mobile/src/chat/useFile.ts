import type { TransferFile } from "@chatara/client-core";
import { useDownload } from "@chatara/client-core/react";
import { useCallback, useEffect, useState } from "react";
import { useChat } from "./ChatProvider.tsx";

interface FileOptions {
  /** Langsung diunduh begitu tampil. Untuk yang kecil saja. */
  isAutomatic?: boolean;
}

/** File di HP ini, dan cara mengunduhnya kalau belum ada. */
export function useFile(file: TransferFile, { isAutomatic = false }: FileOptions = {}) {
  const { id } = file;
  const chat = useChat();
  if (!chat) throw new Error("useFile dipakai sebelum login");
  const { client, files, online } = chat;
  const [local, setLocal] = useState(() => files.find(id));
  const { download: start, ...state } = useDownload(client.transfers, file);

  const download = useCallback(async () => {
    if (await start()) setLocal(files.find(id));
  }, [start, files, id]);

  // Yang gagal dicoba lagi setelah tersambung kembali.
  useEffect(() => {
    if (isAutomatic && online && !local) download();
  }, [isAutomatic, online, local, download]);

  return { ...state, local, download, isLoading: !local && state.progress !== undefined };
}
