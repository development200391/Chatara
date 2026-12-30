import { PHOTO_BATCH_MAX, TEXT_MAX } from "@chatara/client-core";
import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { fontFamily, malam, useTheme } from "../theme.ts";
import { Button } from "../ui/Button.tsx";
import { Hint, Text } from "../ui/Text.tsx";
import { type PreparedPhoto, pickPhotos, preparePhoto } from "./photo.ts";

interface ComposerProps {
  title: string;
  /** `text` boleh kosong kalau ada fotonya. */
  onSend: (text: string, photos: PreparedPhoto[]) => Promise<void>;
}

export function Composer({ title, onSend }: ComposerProps) {
  const theme = useTheme();
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function addPhotos() {
    const free = PHOTO_BATCH_MAX - photos.length;
    if (busy) return;
    if (free === 0) {
      setError(`Maksimal ${PHOTO_BATCH_MAX} foto sekali kirim.`);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      // Satu per satu, karena foto dari kamera butuh banyak memori saat dibuka.
      for (const asset of await pickPhotos(free)) {
        const prepared = await preparePhoto(asset);
        setPhotos((all) => [...all, prepared]);
      }
    } catch {
      setError("Ada foto yang tidak bisa dibuka.");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    const trimmed = text.trim();
    if (busy || (!trimmed && photos.length === 0)) return;
    setText("");
    setPhotos([]);
    setError(undefined);
    try {
      await onSend(trimmed, photos);
    } catch {
      // Hampir selalu karena penyimpanan HP sudah penuh.
      setError("Pesannya tidak bisa disimpan. Cek sisa penyimpanan HP kamu.");
    }
  }

  return (
    <View>
      {photos.length > 0 && (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.tray}
        >
          {photos.map((prepared, index) => (
            <Pressable
              key={prepared.photo.id}
              onPress={() => setPhotos((all) => all.filter((one) => one !== prepared))}
              accessibilityRole="button"
              accessibilityLabel={`Hapus foto ${index + 1}`}
            >
              <Image source={{ uri: prepared.uri }} style={styles.thumbnail} />
              <View style={styles.remove}>
                <Text style={styles.cross}>×</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {error && (
        <Hint isError style={styles.hint}>
          {error}
        </Hint>
      )}
      <View style={styles.composer}>
        <Pressable
          onPress={addPhotos}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Kirim foto"
          android_ripple={{ color: theme.pending, borderless: true, radius: 24 }}
          style={[styles.attach, busy && styles.busy]}
        >
          <View style={[styles.line, { backgroundColor: theme.text }]} />
          <View style={[styles.line, styles.upright, { backgroundColor: theme.text }]} />
        </Pressable>
        <TextInput
          accessibilityLabel={`Pesan untuk ${title}`}
          placeholder="Tulis pesan"
          placeholderTextColor={theme.textSoft}
          cursorColor={theme.text}
          multiline
          maxLength={TEXT_MAX}
          value={text}
          onChangeText={setText}
          style={[styles.input, { color: theme.text, borderColor: theme.line }]}
        />
        <Button title="Kirim" onPress={send} disabled={busy} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tray: { gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  thumbnail: { width: 72, height: 72, borderRadius: 14 },
  remove: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: malam,
  },
  cross: { marginTop: -3, color: "#FFFFFF", lineHeight: 22 },
  hint: { paddingHorizontal: 16, paddingTop: 8 },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingLeft: 8,
    paddingRight: 16,
    paddingVertical: 8,
  },
  attach: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  busy: { opacity: 0.4 },
  line: { position: "absolute", width: 18, height: 2, borderRadius: 1 },
  upright: { transform: [{ rotate: "90deg" }] },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 160,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderWidth: 2,
    borderRadius: 24,
    fontFamily,
    fontSize: 16,
  },
});
