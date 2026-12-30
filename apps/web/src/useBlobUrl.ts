import { useEffect, useState } from "react";

/** Alamat sementara untuk menampilkan `blob`, dilepas lagi saat sudah tidak dipakai. */
export function useBlobUrl(blob: Blob | undefined, type?: string) {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(type ? blob.slice(0, blob.size, type) : blob);
    setUrl(next);
    return () => {
      setUrl(undefined);
      URL.revokeObjectURL(next);
    };
  }, [blob, type]);

  return url;
}
