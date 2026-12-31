import {
  formatDuration,
  formatSize,
  type Photo,
  pictureBox,
  previewUrl,
  type Video,
} from "@chatara/client-core";
import { useVideoPlayer, VideoView } from "expo-video";
import { type ReactNode, useState } from "react";
import { Image, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCallLayout } from "../calls/CallLayer.tsx";
import { malam, useTheme } from "../theme.ts";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { useFile } from "./useFile.ts";
import { stopVoice } from "./voicePlayer.ts";

interface PictureMessageProps {
  picture: Photo | Video;
  own: boolean;
  onLongPress: () => void;
}

/**
 * Foto atau video di dalam chat. Selama belum diunduh, yang tampil gambar kecilnya.
 * Foto langsung diunduh. Video bisa besar, jadi baru diunduh setelah ditekan.
 */
export function PictureMessage({ picture, own, onLongPress }: PictureMessageProps) {
  const theme = useTheme();
  const isPhoto = picture.kind === "image";
  const file = useFile(picture, { isAutomatic: isPhoto });
  const { local, isLoading, progress, failed, download, cancel } = file;
  const [isOpen, setIsOpen] = useState(false);
  const { isCovering } = useCallLayout();

  function handlePress() {
    if (local) {
      stopVoice();
      setIsOpen(true);
    } else if (isLoading && !isPhoto) cancel();
    else download();
  }

  const label = labelOf(picture, { isLocal: local !== undefined, isLoading });

  return (
    <>
      <Pressable
        onPress={handlePress}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel={failed ? `Gagal dimuat. ${label}` : label}
        style={[
          styles.picture,
          own ? styles.own : styles.other,
          pictureBox(picture),
          { backgroundColor: theme.pending },
        ]}
      >
        <Image
          source={{ uri: isPhoto && local ? local.uri : previewUrl(picture) }}
          style={styles.fill}
        />
        {!isPhoto && (
          <View style={styles.middle}>
            <View style={styles.badge}>
              {isLoading ? (
                <Text style={styles.small}>{progress}%</Text>
              ) : (
                <Icon name={local ? "play" : "download"} color="#FFFFFF" />
              )}
            </View>
          </View>
        )}
        {failed ? (
          <Text style={[styles.small, styles.failed]}>Gagal dimuat. Coba lagi</Text>
        ) : (
          !isPhoto && <Text style={[styles.small, styles.detail]}>{detailOf(picture, local)}</Text>
        )}
      </Pressable>
      {local && (
        <Modal
          visible={isOpen && !isCovering}
          onRequestClose={() => setIsOpen(false)}
          animationType="fade"
        >
          <Viewer
            onClose={() => setIsOpen(false)}
            // Aplikasi galeri di HP bisa memperbesar, menyimpan, dan membagikannya.
            onOpenElsewhere={() => local.preview({ mimeType: picture.mime }).catch(() => {})}
          >
            {isPhoto ? (
              <Image
                source={{ uri: local.uri }}
                style={styles.fill}
                resizeMode="contain"
                accessibilityLabel="Foto dari chat"
              />
            ) : (
              <Player uri={local.uri} />
            )}
          </Viewer>
        </Modal>
      )}
    </>
  );
}

const detailOf = ({ size, duration }: Video, local: unknown) =>
  local ? (duration > 0 ? formatDuration(duration) : "Video") : formatSize(size);

function labelOf(
  picture: Photo | Video,
  { isLocal, isLoading }: { isLocal: boolean; isLoading: boolean },
) {
  if (picture.kind === "image") return "Buka foto";
  if (isLoading) return "Batalkan unduhan video";
  return `${isLocal ? "Putar" : "Unduh"} video, ${detailOf(picture, isLocal)}`;
}

function Player({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (created) => created.play());
  return <VideoView player={player} style={styles.fill} nativeControls />;
}

interface ViewerProps {
  onClose: () => void;
  onOpenElsewhere: () => void;
  children: ReactNode;
}

function Viewer({ onClose, onOpenElsewhere, children }: ViewerProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.bar}>
        <ViewerButton title="Buka di galeri" onPress={onOpenElsewhere} />
        <ViewerButton title="Tutup" onPress={onClose} />
      </View>
      {children}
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
  picture: { maxWidth: "100%", borderRadius: 22, overflow: "hidden" },
  own: { borderBottomRightRadius: 4 },
  other: { borderBottomLeftRadius: 4 },
  middle: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${malam}CC`,
  },
  small: { color: "#FFFFFF", fontSize: 14, lineHeight: 21, fontVariant: ["tabular-nums"] },
  detail: {
    position: "absolute",
    left: 10,
    bottom: 10,
    paddingHorizontal: 8,
    borderRadius: 11,
    overflow: "hidden",
    backgroundColor: `${malam}CC`,
  },
  failed: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    padding: 8,
    backgroundColor: malam,
    textAlign: "center",
  },
  viewer: { flex: 1, backgroundColor: malam },
  bar: { flexDirection: "row", justifyContent: "flex-end", gap: 24, paddingHorizontal: 16 },
  action: { minHeight: 48, justifyContent: "center" },
  white: { color: "#FFFFFF", fontWeight: "600" },
});
