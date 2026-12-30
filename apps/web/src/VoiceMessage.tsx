import { formatDuration, type Voice } from "@chatara/client-core";
import { useRef, useState } from "react";
import { Icon } from "./Icon.tsx";
import { playOnly } from "./playOnly.ts";
import { type FileSource, useDownloadOnView, useFile } from "./useFile.ts";

/** Pesan suara. Ukurannya kecil, jadi diunduh begitu terlihat. */
export function VoiceMessage({ voice, source }: { voice: Voice; source: FileSource }) {
  const box = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const file = useFile(voice, source);
  const { url, failed, download } = file;
  useDownloadOnView(box, file);

  const length = formatDuration(voice.duration);

  function toggle() {
    if (!url) download();
    else if (isPlaying) audio.current?.pause();
    else audio.current?.play().catch(() => {});
  }

  return (
    <div className="bubble voice" ref={box}>
      <button
        type="button"
        className="round"
        aria-label={isPlaying ? "Jeda" : `Putar pesan suara, ${length}`}
        onClick={toggle}
      >
        <Icon name={isPlaying ? "pause" : "play"} />
      </button>
      <input
        type="range"
        aria-label="Posisi pesan suara"
        aria-valuetext={formatDuration(time)}
        min={0}
        max={voice.duration}
        step={0.1}
        value={time}
        disabled={!url}
        onChange={({ target }) => {
          setTime(target.valueAsNumber);
          if (audio.current) audio.current.currentTime = target.valueAsNumber;
        }}
      />
      <span className="time">
        {failed ? "Gagal dimuat" : isPlaying || time > 0 ? formatDuration(time) : length}
      </span>
      {url && (
        // biome-ignore lint/a11y/useMediaCaption: pesan suara dari pengguna tidak punya teks
        <audio
          ref={audio}
          src={url}
          onPlay={(event) => {
            playOnly(event);
            setIsPlaying(true);
          }}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={({ currentTarget }) => setTime(currentTarget.currentTime)}
          onEnded={() => {
            setIsPlaying(false);
            setTime(0);
          }}
        />
      )}
    </div>
  );
}
