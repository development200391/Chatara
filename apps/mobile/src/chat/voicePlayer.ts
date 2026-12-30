import { type AudioPlayer, createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { useSyncExternalStore } from "react";

interface Playing {
  id: string;
  isPlaying: boolean;
  /** Dalam detik. */
  time: number;
}

// Satu pemutar untuk seluruh aplikasi, jadi dua pesan suara tidak terdengar bersamaan.
let player: AudioPlayer | undefined;
let playing: Playing | undefined;
const listeners = new Set<() => void>();

function update(next: Playing | undefined) {
  playing = next;
  for (const listener of listeners) listener();
}

/** Memutar dari `time`, atau berhenti sebentar kalau pesan ini sedang diputar. */
export function toggleVoice(id: string, uri: string) {
  if (player && playing?.id === id) {
    if (playing.isPlaying) player.pause();
    else player.play();
    return;
  }
  stopVoice();
  // Musik dari aplikasi lain berhenti selama pesannya diputar.
  setAudioModeAsync({ interruptionMode: "doNotMix" }).catch(() => {});
  const current = createAudioPlayer({ uri }, { updateInterval: 100 });
  player = current;
  update({ id, isPlaying: true, time: 0 });
  current.addListener("playbackStatusUpdate", (status) => {
    if (player !== current) return;
    if (status.didJustFinish) stopVoice();
    else if (status.isLoaded) update({ id, isPlaying: status.playing, time: status.currentTime });
  });
  current.play();
}

export function seekVoice(time: number) {
  if (!player || !playing) return;
  update({ ...playing, time });
  player.seekTo(time).catch(() => {});
}

export function stopVoice() {
  player?.remove();
  player = undefined;
  update(undefined);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `undefined` kalau pesan suara ini tidak sedang dibuka. */
export const usePlaying = (id: string) =>
  useSyncExternalStore(subscribe, () => (playing?.id === id ? playing : undefined));
