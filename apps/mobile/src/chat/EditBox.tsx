import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../ui/Button.tsx";
import { Hint } from "../ui/Text.tsx";
import { MessageInput } from "./MessageInput.tsx";

interface EditBoxProps {
  original: string;
  onSave: (text: string) => Promise<void>;
  onClose: () => void;
}

/** Menggantikan kotak tulis selama sebuah pesan diedit. */
export function EditBox({ original, onSave, onClose }: EditBoxProps) {
  const [text, setText] = useState(original);
  const [failed, setFailed] = useState(false);
  const trimmed = text.trim();

  async function save() {
    try {
      if (trimmed !== original) await onSave(trimmed);
      onClose();
    } catch {
      setFailed(true);
    }
  }

  return (
    <View style={styles.box}>
      <Hint isError={failed}>
        {failed ? "Tidak bisa disimpan. Cek sisa penyimpanan HP kamu." : "Edit pesan"}
      </Hint>
      <MessageInput label="Edit pesan" value={text} onChange={setText} autoFocus />
      <View style={styles.buttons}>
        <Button kind="quiet" title="Batal" onPress={onClose} />
        <Button title="Simpan" onPress={save} disabled={!trimmed} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
});
