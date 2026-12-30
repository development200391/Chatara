import { useEffect, useRef, useState } from "react";

/** File yang diseret ke mana saja di jendela. Hasilnya `true` selama masih diseret. */
export function useFileDrop(onDrop: (files: File[]) => void) {
  const [isDragging, setIsDragging] = useState(false);
  const latest = useRef(onDrop);
  latest.current = onDrop;

  useEffect(() => {
    const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer?.types.includes("Files");
    function handleOver(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsDragging(true);
    }
    function handleLeave({ relatedTarget }: DragEvent) {
      // Berpindah antar bagian halaman juga memicu ini. Kosong berarti keluar dari jendela.
      if (relatedTarget === null) setIsDragging(false);
    }
    function handleDrop(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsDragging(false);
      latest.current([...(event.dataTransfer?.files ?? [])]);
    }
    window.addEventListener("dragover", handleOver);
    window.addEventListener("dragleave", handleLeave);
    window.addEventListener("drop", handleDrop);
    return () => {
      window.removeEventListener("dragover", handleOver);
      window.removeEventListener("dragleave", handleLeave);
      window.removeEventListener("drop", handleDrop);
    };
  }, []);

  return isDragging;
}
