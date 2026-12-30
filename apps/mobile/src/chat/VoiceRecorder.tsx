import { formatDuration, messageOf, ShownError, VOICE_MAX, type Voice } from "@chatara/client-core";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { File } from "expo-file-system";
import { useKeepAwake } from "expo-keep-awake";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../ui/Button.tsx";
import { Hint, Text } from "../ui/Text.tsx";
import { stopVoice } from "./voicePlayer.ts";

export interface Recording extends Pick<Voice, "size" | "mime" | "duration"> {
  uri: string;
}

/** AAC di dalam MP4, yang bisa diputar di semua browser dan HP. Sekitar 360 KB per menit. */
const options = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 48_000 };

interface VoiceRecorderProps {
  onSend: (recording: Recording) => void;
  onClose: () => void;
}

/** Menggantikan kotak tulis selama merekam. Berhenti sebentar kalau aplikasinya ditinggalkan. */
export function VoiceRecorder({ onSend, onClose }: VoiceRecorderProps) {
  // Layar yang mati menghentikan rekaman.
  useKeepAwake();
  const recorder = useAudioRecorder(options);
  const { durationMillis } = useAudioRecorderState(recorder, 200);
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState<string>();
  const isDone = useRef(false);
  const seconds = durationMillis / 1000;
  const isFull = seconds >= VOICE_MAX;

  // Tidak dikirim sendiri. Rekamannya menunggu sampai pengguna menekan Kirim.
  useEffect(() => {
    if (isFull) recorder.pause();
  }, [recorder, isFull]);

  useEffect(() => {
    let isClosed = false;
    async function start() {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted) {
        throw new ShownError(
          "Izin mikrofon ditolak. Izinkan dulu lewat pengaturan aplikasi di HP.",
        );
      }
      stopVoice();
      await recorder.prepareToRecordAsync();
      if (isClosed) return;
      recorder.record();
      setIsReady(true);
    }
    start().catch((reason) => setError(messageOf(reason)));
    return () => {
      isClosed = true;
    };
  }, [recorder]);

  async function send() {
    if (isDone.current) return;
    isDone.current = true;
    try {
      await recorder.stop();
      if (!recorder.uri) throw new Error("Rekamannya tidak ada");
      const { uri, size } = new File(recorder.uri);
      onSend({ uri, size, mime: "audio/mp4", duration: seconds });
    } catch (reason) {
      setError(messageOf(reason));
    }
  }

  return (
    <View style={styles.recorder}>
      <Button kind="link" title={error ? "Tutup" : "Batal"} onPress={onClose} />
      <View style={styles.status}>
        {error ? (
          <Hint isError>{error}</Hint>
        ) : (
          <Text style={styles.time}>
            {!isReady && "Menyiapkan mikrofon"}
            {isReady && `${isFull ? "Batas maksimal" : "Merekam"} ${formatDuration(seconds)}`}
          </Text>
        )}
      </View>
      {!error && <Button title="Kirim" onPress={send} disabled={seconds < 1} />}
    </View>
  );
}

const styles = StyleSheet.create({
  recorder: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 8,
    paddingHorizontal: 16,
  },
  status: { flex: 1 },
  time: { fontVariant: ["tabular-nums"] },
});
