import { type Photo, photoBox, previewUrl, type Transfers } from "@chatara/client-core";
import { useCallback, useEffect, useState } from "react";
import { Image, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { malam, useTheme } from "../theme.ts";
import { Text } from "../ui/Text.tsx";
import type { LocalFiles } from "./files.ts";

interface PhotoMessageProps {
  photo: Photo;
  own: boolean;
  files: LocalFiles;
  transfers: Transfers;
}

/** Foto di dalam chat. Selama belum diunduh, yang tampil gambar kecilnya. */
export function PhotoMessage({ photo, own, files, transfers }: PhotoMessageProps) {
  const { id, mime } = photo;
  const theme = useTheme();
  const [file, setFile] = useState(() => files.find(id));
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  const download = useCallback(() => {
    setFailed(false);
    transfers.download(id).then(
      () => setFile(files.find(id)),
      () => setFailed(true),
    );
  }, [files, transfers, id]);

  useEffect(() => {
    if (!file) download();
  }, [file, download]);

  return (
    <>
      <Pressable
        onPress={() => (file ? setOpen(true) : download())}
        accessibilityRole="button"
        accessibilityLabel={failed ? "Foto gagal dimuat. Coba lagi" : "Buka foto"}
        style={[
          styles.photo,
          own ? styles.own : styles.other,
          photoBox(photo),
          { backgroundColor: theme.pending },
        ]}
      >
        <Image source={{ uri: file?.uri ?? previewUrl(photo) }} style={styles.fill} />
        {failed && <Text style={styles.failed}>Gagal dimuat. Coba lagi</Text>}
      </Pressable>
      {file && (
        <Modal visible={open} onRequestClose={() => setOpen(false)} animationType="fade">
          <PhotoViewer
            uri={file.uri}
            onClose={() => setOpen(false)}
            // Aplikasi galeri di HP bisa memperbesar, menyimpan, dan membagikannya.
            onOpenElsewhere={() => file.preview({ mimeType: mime }).catch(() => {})}
          />
        </Modal>
      )}
    </>
  );
}

interface PhotoViewerProps {
  uri: string;
  onClose: () => void;
  onOpenElsewhere: () => void;
}

function PhotoViewer({ uri, onClose, onOpenElsewhere }: PhotoViewerProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.bar}>
        <ViewerButton title="Buka di galeri" onPress={onOpenElsewhere} />
        <ViewerButton title="Tutup" onPress={onClose} />
      </View>
      <Image
        source={{ uri }}
        style={styles.fill}
        resizeMode="contain"
        accessibilityLabel="Foto dari chat"
      />
    </View>
  );
}

const ViewerButton = ({ title, onPress }: { title: string; onPress: () => void }) => (
  <Pressable onPress={onPress} accessibilityRole="button" style={styles.action}>
    <Text style={styles.white}>{title}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  fill: { flex: 1 },
  photo: { maxWidth: "100%", borderRadius: 22, overflow: "hidden" },
  own: { borderBottomRightRadius: 4 },
  other: { borderBottomLeftRadius: 4 },
  failed: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    padding: 8,
    backgroundColor: malam,
    color: "#FFFFFF",
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },
  viewer: { flex: 1, backgroundColor: malam },
  bar: { flexDirection: "row", justifyContent: "flex-end", gap: 24, paddingHorizontal: 16 },
  action: { minHeight: 48, justifyContent: "center" },
  white: { color: "#FFFFFF", fontWeight: "600" },
});
