import { TEXT_MAX } from "@chatara/client-core";
import type { ClipboardEventHandler, KeyboardEvent, RefObject } from "react";

// Di HP, Enter dipakai untuk baris baru dan pesan dikirim lewat tombol. Kotaknya juga tidak
// langsung dipilih, supaya papan ketik tidak menutupi chat yang baru dibuka.
export const hasKeyboard = !window.matchMedia("(pointer: coarse)").matches;

interface MessageInputProps {
  ref: RefObject<HTMLTextAreaElement | null>;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
  onEscape: () => void;
  onPaste?: ClipboardEventHandler;
}

/** Kotak tulis yang tingginya mengikuti isinya. */
export function MessageInput({
  ref,
  label,
  value,
  onChange,
  onEnter,
  onEscape,
  onPaste,
}: MessageInputProps) {
  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") onEscape();
    // Enter saat memilih huruf di papan ketik Jepang atau Mandarin bukan untuk mengirim.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!hasKeyboard) return;
    event.preventDefault();
    onEnter();
  }

  return (
    <textarea
      ref={ref}
      aria-label={label}
      placeholder="Tulis pesan"
      rows={Math.min(6, value.split("\n").length)}
      maxLength={TEXT_MAX}
      value={value}
      onChange={({ target }) => onChange(target.value)}
      onKeyDown={handleKeyDown}
      onPaste={onPaste}
    />
  );
}
