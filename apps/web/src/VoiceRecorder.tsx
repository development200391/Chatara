import { formatDuration, messageOf, VOICE_MAX } from "@chatara/client-core";
import { useEffect, useRef, useState } from "react";
import { type Recorder, type Recording, startRecording } from "./recorder.ts";

interface VoiceRecorderProps {
  onSend: (recording: Recording) => void;
  onClose: () => void;
}

const statusOf = (seconds: number | undefined) => {
  if (seconds === undefined) return "Menunggu izin mikrofon";
  return seconds < VOICE_MAX ? "Merekam" : "Sudah batas maksimal";
};

/** Menggantikan kotak tulis selama merekam. */
export function VoiceRecorder({ onSend, onClose }: VoiceRecorderProps) {
  const [seconds, setSeconds] = useState<number>();
  const [error, setError] = useState<string>();
  const recorder = useRef<Recorder>(undefined);

  useEffect(() => {
    let isClosed = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    startRecording().then(
      (started) => {
        if (isClosed) return started.cancel();
        recorder.current = started;
        setSeconds(0);
        timer = setInterval(() => setSeconds(started.seconds()), 200);
      },
      (reason) => setError(messageOf(reason)),
    );
    return () => {
      isClosed = true;
      clearInterval(timer);
      recorder.current?.cancel();
    };
  }, []);

  async function send() {
    const current = recorder.current;
    if (!current) return;
    recorder.current = undefined;
    onSend(await current.stop());
  }

  return (
    <div className="recorder">
      <button type="button" className="link" onClick={onClose}>
        {error ? "Tutup" : "Batal"}
      </button>
      {error ? (
        <p className="is-error" role="alert">
          {error}
        </p>
      ) : (
        <p>
          <span role="status">{statusOf(seconds)}</span>{" "}
          {seconds !== undefined && <time>{formatDuration(seconds)}</time>}
        </p>
      )}
      {!error && (
        <button type="button" className="button" disabled={!seconds || seconds < 1} onClick={send}>
          Kirim
        </button>
      )}
    </div>
  );
}
