import { formatDuration, type Voice } from "@chatara/client-core";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { kunyit, malam, useTheme } from "../theme.ts";
import { bubble } from "../ui/Bubble.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { useFile } from "./useFile.ts";
import { seekVoice, toggleVoice, usePlaying } from "./voicePlayer.ts";

interface VoiceMessageProps {
  voice: Voice;
  own: boolean;
  onLongPress: () => void;
}

/** Pesan suara. Ukurannya kecil, jadi langsung diunduh. */
export function VoiceMessage({ voice, own, onLongPress }: VoiceMessageProps) {
  const { id, duration } = voice;
  const theme = useTheme();
  const { local, failed, download } = useFile(voice, { isAutomatic: true });
  const playing = usePlaying(id);
  const [width, setWidth] = useState(0);

  const color = own ? "#FFFFFF" : theme.text;
  const time = playing?.time ?? 0;
  const progress = duration > 0 ? Math.min(1, time / duration) : 0;

  return (
    <Pressable
      // Pembaca layar memakai tombol putar di dalamnya.
      accessible={false}
      onLongPress={onLongPress}
      style={[
        styles.voice,
        own ? bubble.answer : bubble.ask,
        { backgroundColor: own ? theme.ask : theme.pending },
      ]}
    >
      <Pressable
        onPress={() => (local ? toggleVoice(id, local.uri) : download())}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel={
          playing?.isPlaying ? "Jeda" : `Putar pesan suara, ${formatDuration(duration)}`
        }
        android_ripple={{ color: "#00000033", borderless: true, radius: 20 }}
        style={styles.button}
      >
        <Icon name={playing?.isPlaying ? "pause" : "play"} color={malam} />
      </Pressable>
      <Pressable
        // Menekan garisnya melompat ke bagian itu. Hanya bisa kalau sudah mulai diputar.
        onPress={({ nativeEvent }) =>
          width && seekVoice((nativeEvent.locationX / width) * duration)
        }
        onLongPress={onLongPress}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        disabled={!playing}
        accessible={false}
        style={styles.track}
      >
        <View style={[styles.line, styles.rest, { backgroundColor: color }]} />
        <View style={[styles.line, { width: `${progress * 100}%`, backgroundColor: color }]} />
      </Pressable>
      <Text style={[styles.time, { color }]}>
        {failed ? "Gagal" : formatDuration(playing ? time : duration)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  voice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    width: 260,
    maxWidth: "100%",
    paddingLeft: 8,
    paddingRight: 16,
    paddingVertical: 8,
    borderRadius: 22,
  },
  button: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: kunyit,
  },
  track: { flex: 1, height: 40, justifyContent: "center" },
  line: { position: "absolute", height: 4, borderRadius: 2 },
  rest: { width: "100%", opacity: 0.35 },
  time: { fontSize: 14, fontVariant: ["tabular-nums"] },
});
