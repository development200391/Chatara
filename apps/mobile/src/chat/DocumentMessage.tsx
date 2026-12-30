import { type DocumentFile, formatSize } from "@chatara/client-core";
import { Directory, File, Paths } from "expo-file-system";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../theme.ts";
import { bubble } from "../ui/Bubble.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { useFile } from "./useFile.ts";

interface DocumentMessageProps {
  document: DocumentFile;
  own: boolean;
  onLongPress: () => void;
}

/** File di dalam chat. Tekan untuk mengunduh, lalu tekan lagi untuk membukanya. */
export function DocumentMessage({ document, own, onLongPress }: DocumentMessageProps) {
  const theme = useTheme();
  const { local, isLoading, progress, failed, download, cancel } = useFile(document);
  const [note, setNote] = useState<keyof typeof notes>();
  const color = own ? "#FFFFFF" : theme.text;

  async function handlePress() {
    if (isLoading) return cancel();
    if (!local) return download();
    const copy = await copyWithName(local, document);
    if (note === "cannotOpen") {
      await copy.copy(await Directory.pickDirectoryAsync(), { overwrite: true });
      setNote("saved");
    } else {
      setNote(undefined);
      await copy.preview({ title: document.name }).catch(() => setNote("cannotOpen"));
    }
  }

  const detail = isLoading
    ? `Mengunduh ${progress}%`
    : failed
      ? "Gagal diunduh. Coba lagi"
      : note
        ? notes[note]
        : formatSize(document.size);

  return (
    <Pressable
      // Gagalnya hanya kalau pengguna batal memilih folder.
      onPress={() => handlePress().catch(() => {})}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${document.name}, ${detail}`}
      accessibilityHint={isLoading ? "Membatalkan unduhan" : local ? "Membuka file" : "Mengunduh"}
      style={[
        styles.document,
        own ? bubble.answer : bubble.ask,
        { backgroundColor: own ? theme.ask : theme.pending },
      ]}
    >
      <Icon name={local ? "file" : "download"} color={color} />
      <View style={styles.text}>
        <Text style={[styles.name, { color }]} numberOfLines={4}>
          {document.name}
        </Text>
        <Text style={[styles.detail, { color }]}>{detail}</Text>
      </View>
    </Pressable>
  );
}

const notes = {
  cannotOpen: "Tidak ada aplikasi yang bisa membukanya. Tekan untuk menyimpan",
  saved: "Tersimpan",
};

/** Disalin dengan nama aslinya, supaya aplikasi lain mengenali jenis dan namanya. */
async function copyWithName(local: File, { id, name }: DocumentFile) {
  const folder = new Directory(Paths.cache, "dibuka", id);
  folder.create({ intermediates: true, idempotent: true });
  const copy = new File(folder, name);
  if (!copy.exists) await local.copy(copy);
  return copy;
}

const styles = StyleSheet.create({
  document: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    maxWidth: "100%",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
  },
  text: { flexShrink: 1 },
  name: { fontWeight: "600" },
  detail: { fontSize: 14, lineHeight: 21, fontVariant: ["tabular-nums"] },
});
