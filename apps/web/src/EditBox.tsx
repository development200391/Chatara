import { useEffect, useRef, useState } from "react";
import { MessageInput } from "./MessageInput.tsx";

interface EditBoxProps {
  original: string;
  onSave: (text: string) => Promise<void>;
  onClose: () => void;
}

/** Menggantikan kotak tulis selama sebuah pesan diedit. */
export function EditBox({ original, onSave, onClose }: EditBoxProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(original);
  const [failed, setFailed] = useState(false);
  const trimmed = text.trim();

  useEffect(() => {
    input.current?.focus();
    input.current?.setSelectionRange(original.length, original.length);
  }, [original]);

  async function save() {
    if (!trimmed) return;
    try {
      if (trimmed !== original) await onSave(trimmed);
      onClose();
    } catch {
      setFailed(true);
    }
  }

  return (
    <form
      className="composer is-editing"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <p className={failed ? "note is-error" : "note"} role="status">
        {failed ? "Tidak bisa disimpan di browser ini. Cek sisa penyimpanannya." : "Edit pesan"}
      </p>
      <MessageInput
        ref={input}
        label="Edit pesan"
        value={text}
        onChange={setText}
        onEnter={save}
        onEscape={onClose}
      />
      <div className="buttons">
        <button type="button" className="button button-quiet" onClick={onClose}>
          Batal
        </button>
        <button type="submit" className="button" disabled={!trimmed}>
          Simpan
        </button>
      </div>
    </form>
  );
}
