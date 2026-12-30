import {
  BATCH_MAX,
  createId,
  formatDuration,
  formatSize,
  messageOf,
  previewUrl,
  TEXT_MAX,
} from "@chatara/client-core";
import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { fontFamily, malam, useTheme } from "../theme.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Hint, Text } from "../ui/Text.tsx";
import {
  type Prepared,
  pickDocuments,
  pickMedia,
  prepareDocument,
  prepareMedia,
} from "./prepare.ts";
import { type Recording, VoiceRecorder } from "./VoiceRecorder.tsx";

interface ComposerProps {
  title: string;
  onTyping: () => void;
  /** `text` boleh kosong kalau ada filenya. */
  onSend: (text: string, files: Prepared[]) => Promise<void>;
}

export function Composer({ title, onTyping, onSend }: ComposerProps) {
  const theme = useTheme();
  const [text, setText] = useState("");
  const [isChoosing, setIsChoosing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const { items, busy, error, setError, add, remove, clear } = useTray();

  const trimmed = text.trim();
  const isEmpty = !trimmed && items.length === 0 && !busy;

  async function deliver(message: string, files: Prepared[]) {
    try {
      await onSend(message, files);
    } catch {
      // Hampir selalu karena penyimpanan HP sudah penuh.
      setError("Pesannya tidak bisa disimpan. Cek sisa penyimpanan HP kamu.");
    }
  }

  function send() {
    if (busy || isEmpty) return;
    setText("");
    setIsChoosing(false);
    clear();
    return deliver(trimmed, items);
  }

  function sendVoice({ uri, ...recording }: Recording) {
    setIsRecording(false);
    return deliver("", [{ attachment: { kind: "voice", id: createId(), ...recording }, uri }]);
  }

  if (isRecording) {
    return <VoiceRecorder onSend={sendVoice} onClose={() => setIsRecording(false)} />;
  }

  return (
    <View>
      {isChoosing && (
        <View style={styles.choices}>
          <Button
            kind="quiet"
            title="Foto dan video"
            onPress={() => {
              setIsChoosing(false);
              add(pickMedia, prepareMedia);
            }}
          />
          <Button
            kind="quiet"
            title="File"
            onPress={() => {
              setIsChoosing(false);
              add(pickDocuments, prepareDocument);
            }}
          />
        </View>
      )}
      {items.length > 0 && (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.tray}
        >
          {items.map((prepared, index) => (
            <Pressable
              key={prepared.attachment.id}
              onPress={() => remove(prepared)}
              accessibilityRole="button"
              accessibilityLabel={`Hapus file ${index + 1}`}
            >
              <TrayItem prepared={prepared} />
              <View style={styles.remove}>
                <Text style={styles.cross}>×</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {(busy || error) && (
        <Hint isError={!busy} style={styles.hint}>
          {busy ? "Menyiapkan" : error}
        </Hint>
      )}
      <View style={styles.composer}>
        <Pressable
          onPress={() => setIsChoosing(!isChoosing)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Kirim foto, video, atau file"
          accessibilityState={{ expanded: isChoosing }}
          android_ripple={{ color: theme.pending, borderless: true, radius: 24 }}
          style={[styles.round, busy && styles.busy]}
        >
          <Icon name="add" color={theme.text} />
        </Pressable>
        <TextInput
          accessibilityLabel={`Pesan untuk ${title}`}
          placeholder="Tulis pesan"
          placeholderTextColor={theme.textSoft}
          cursorColor={theme.text}
          multiline
          maxLength={TEXT_MAX}
          value={text}
          onChangeText={(value) => {
            setText(value);
            if (value) onTyping();
          }}
          style={[styles.input, { color: theme.text, borderColor: theme.line }]}
        />
        {isEmpty ? (
          <Pressable
            onPress={() => setIsRecording(true)}
            accessibilityRole="button"
            accessibilityLabel="Rekam pesan suara"
            android_ripple={{ color: "#FFFFFF33", borderless: true, radius: 24 }}
            style={[styles.round, { backgroundColor: theme.ask }]}
          >
            <Icon name="microphone" color="#FFFFFF" />
          </Pressable>
        ) : (
          <Button title="Kirim" onPress={send} disabled={busy} />
        )}
      </View>
    </View>
  );
}

/** Yang sudah dipilih dan belum dikirim. */
function useTray() {
  const [items, setItems] = useState<Prepared[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function add<Picked>(
    pick: (limit: number) => Promise<Picked[]>,
    prepare: (picked: Picked) => Promise<Prepared>,
  ) {
    const free = BATCH_MAX - items.length;
    const tooMany = `Maksimal ${BATCH_MAX} sekali kirim.`;
    if (busy) return;
    if (free === 0) {
      setError(tooMany);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const picked = await pick(free);
      const errors = picked.length > free ? [tooMany] : [];
      // Satu per satu, karena foto dari kamera butuh banyak memori saat dibuka.
      for (const one of picked.slice(0, free)) {
        try {
          const prepared = await prepare(one);
          setItems((all) => [...all, prepared]);
        } catch (reason) {
          errors.push(messageOf(reason));
        }
      }
      setError(errors.join(" "));
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setBusy(false);
    }
  }

  return {
    items,
    busy,
    error,
    setError,
    add,
    remove: (prepared: Prepared) => setItems((all) => all.filter((one) => one !== prepared)),
    clear() {
      setItems([]);
      setError(undefined);
    },
  };
}

function TrayItem({ prepared: { attachment, uri } }: { prepared: Prepared }) {
  const theme = useTheme();
  if (attachment.kind === "file") {
    return (
      <View style={[styles.document, { backgroundColor: theme.pending }]}>
        <Text style={styles.name} numberOfLines={2}>
          {attachment.name}
        </Text>
        <Hint>{formatSize(attachment.size)}</Hint>
      </View>
    );
  }
  const isVideo = attachment.kind === "video";
  return (
    <View>
      <Image source={{ uri: isVideo ? previewUrl(attachment) : uri }} style={styles.thumbnail} />
      {isVideo && attachment.duration > 0 && (
        <Text style={styles.duration}>{formatDuration(attachment.duration)}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  choices: { flexDirection: "row", gap: 8, paddingHorizontal: 16 },
  tray: { gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  thumbnail: { width: 72, height: 72, borderRadius: 14 },
  document: {
    width: 180,
    height: 72,
    paddingLeft: 12,
    paddingRight: 30,
    borderRadius: 14,
    justifyContent: "center",
  },
  name: { fontSize: 14, lineHeight: 18, fontWeight: "600" },
  duration: {
    position: "absolute",
    left: 4,
    bottom: 4,
    paddingHorizontal: 6,
    borderRadius: 9,
    overflow: "hidden",
    backgroundColor: `${malam}CC`,
    color: "#FFFFFF",
    fontSize: 12,
    lineHeight: 18,
  },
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
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  busy: { opacity: 0.4 },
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
