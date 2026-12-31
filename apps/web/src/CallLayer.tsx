import {
  type Call,
  type Calls,
  callNames,
  describeCall,
  type LocalStore,
  photoOf,
  titleOf,
} from "@chatara/client-core";
import { useCall, useCallStatus } from "@chatara/client-core/react";
import type { User } from "@chatara/shared";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar.tsx";
import { hasOtherCamera } from "./callMedia.ts";
import { desktop } from "./desktop.ts";
import { Icon } from "./Icon.tsx";
import { showNotice } from "./notices.ts";
import { closeNotifications } from "./push.ts";
import { ring } from "./ring.ts";

interface CallLayerProps {
  calls: Calls;
  store: LocalStore;
  user: User;
}

/** Panggilan yang sedang berjalan, di atas halaman mana pun yang sedang dibuka. */
export function CallLayer({ calls, store, user }: CallLayerProps) {
  const call = useCall(calls);
  const conversation = useLiveQuery(
    () => (call ? store.getConversation(call.conversationId) : undefined),
    [store, call?.conversationId],
  );
  useCallEffects(calls, call, conversation && titleOf(conversation, user.id));
  if (!call) return null;

  const partner = {
    name: conversation ? titleOf(conversation, user.id) : "Chatara",
    photo: conversation ? photoOf(conversation, user.id) : null,
  };
  return (
    <>
      {call.sound && <Sound key={call.sound.id} track={call.sound} />}
      {call.phase === "incoming" ? (
        <IncomingCard call={call} calls={calls} partner={partner} />
      ) : (
        <OngoingCall key={call.id} call={call} calls={calls} partner={partner} />
      )}
    </>
  );
}

/** Dering, notifikasi, dan menutup panggilan saat halamannya ditinggalkan. */
function useCallEffects(calls: Calls, call: Call | undefined, title: string | undefined) {
  const { conversationId, phase } = call ?? {};
  const isIncoming = phase === "incoming";
  const text = call && isIncoming ? describeCall(call) : undefined;

  useEffect(() => {
    if (phase === "incoming" || phase === "ringing") return ring(phase);
  }, [phase]);

  useEffect(() => {
    if (!isIncoming) return;
    // Selama foto dibuka besar, yang lain tidak bisa ditekan.
    for (const dialog of document.querySelectorAll("dialog")) dialog.close();
  }, [isIncoming]);

  useEffect(() => {
    if (!conversationId || !title || !text) return;
    // Di browser, notifikasinya dikirim server.
    if (desktop && document.visibilityState !== "visible") {
      showNotice({ conversationId, title, text });
    }
    return () => {
      closeNotifications(conversationId).catch(() => {});
    };
  }, [conversationId, title, text]);

  useEffect(() => {
    window.addEventListener("pagehide", calls.leave);
    return () => window.removeEventListener("pagehide", calls.leave);
  }, [calls]);
}

interface Partner {
  name: string;
  photo: string | null;
}

interface CallViewProps {
  call: Call;
  calls: Calls;
  partner: Partner;
}

/** Tidak merebut fokus, supaya yang sedang mengetik tidak mengangkatnya tanpa sengaja. */
function IncomingCard({ call, calls, partner }: CallViewProps) {
  const status = useCallStatus(call);
  return (
    <section className="call-card" aria-label="Panggilan masuk">
      <Avatar {...partner} />
      <p className="summary" role="alert">
        <strong>{partner.name}</strong>
        <small>{call.error ?? status}</small>
      </p>
      <button type="button" className="button is-danger" onClick={calls.hangUp}>
        Tolak
      </button>
      <button type="button" className="button is-answer" onClick={calls.answer}>
        Angkat
      </button>
    </section>
  );
}

function OngoingCall({ call, calls, partner }: CallViewProps) {
  const [isMinimized, setIsMinimized] = useState(false);
  const status = useCallStatus(call);
  if (isMinimized) {
    return (
      <section className="call-bar" aria-label="Panggilan yang sedang berjalan">
        <button type="button" className="summary" onClick={() => setIsMinimized(false)}>
          <strong>{partner.name}</strong> {status}
        </button>
        <button type="button" className="link" onClick={calls.hangUp}>
          Akhiri
        </button>
      </section>
    );
  }
  return (
    <CallScreen
      call={call}
      calls={calls}
      partner={partner}
      status={status}
      onMinimize={() => setIsMinimized(true)}
    />
  );
}

interface CallScreenProps extends CallViewProps {
  status: string;
  onMinimize: () => void;
}

function CallScreen({ call, calls, partner, status, onMinimize }: CallScreenProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const canSwitch = useOtherCamera(call.camera);

  const { phase, kind, camera, picture, isReady, isMuted, error } = call;
  const isEnded = phase === "ended";
  const canControl = isReady && !isEnded;
  const isWaiting = phase === "ringing" || phase === "connecting";
  const who = (
    <div className="who">
      <h1>{partner.name}</h1>
      <p role="status">{status}</p>
    </div>
  );

  return (
    <dialog
      className="call"
      ref={dialog}
      aria-label={`${callNames[kind]} dengan ${partner.name}`}
      onCancel={(event) => {
        event.preventDefault();
        onMinimize();
      }}
    >
      <header>
        <button type="button" className="link" onClick={onMinimize}>
          Kecilkan
        </button>
        {picture && who}
      </header>
      <div className="stage">
        {picture ? (
          <Picture track={picture} />
        ) : (
          <>
            <div className={isWaiting ? "caller is-waiting" : "caller"}>
              <Avatar {...partner} isLarge />
            </div>
            {who}
          </>
        )}
        {camera && <Picture track={camera} isOwn />}
      </div>
      {error && (
        <p className="call-error" role="alert">
          {error}
        </p>
      )}
      <div className="controls">
        <button
          type="button"
          className="round"
          aria-pressed={isMuted}
          title={isMuted ? "Nyalakan mikrofon" : "Matikan mikrofon"}
          aria-label="Matikan mikrofon"
          onClick={calls.toggleMute}
          disabled={!canControl}
        >
          <Icon name={isMuted ? "microphoneOff" : "microphone"} />
        </button>
        <button
          type="button"
          className="round"
          aria-pressed={camera !== undefined}
          title={camera ? "Matikan kamera" : "Nyalakan kamera"}
          aria-label="Nyalakan kamera"
          onClick={calls.toggleCamera}
          disabled={!canControl}
        >
          <Icon name={camera ? "video" : "videoOff"} />
        </button>
        {camera && canSwitch && (
          <button
            type="button"
            className="round"
            title="Ganti kamera"
            aria-label="Ganti kamera"
            onClick={calls.switchCamera}
          >
            <Icon name="switch" />
          </button>
        )}
        <button
          type="button"
          className="round is-danger"
          title={isEnded ? "Tutup" : "Akhiri panggilan"}
          aria-label={isEnded ? "Tutup" : "Akhiri panggilan"}
          onClick={calls.hangUp}
        >
          <Icon name="hangUp" />
        </button>
      </div>
    </dialog>
  );
}

function useOtherCamera(camera: MediaStreamTrack | undefined) {
  const [hasOther, setHasOther] = useState(false);
  useEffect(() => {
    // Daftarnya baru lengkap setelah izin kameranya diberikan.
    if (camera) hasOtherCamera().then(setHasOther, () => {});
  }, [camera]);
  return hasOther;
}

function useTrack(track: MediaStreamTrack) {
  const player = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    if (player.current) player.current.srcObject = new MediaStream([track]);
  }, [track]);
  return player;
}

/** Terpisah dari gambarnya, supaya tetap terdengar selama layar panggilannya dikecilkan. */
const Sound = ({ track }: { track: MediaStreamTrack }) => (
  // biome-ignore lint/a11y/useMediaCaption: suara panggilan tidak punya teks
  <audio ref={useTrack(track)} autoPlay />
);

function Picture({ track, isOwn = false }: { track: MediaStreamTrack; isOwn?: boolean }) {
  const isMirrored = isOwn && track.getSettings().facingMode !== "environment";
  const name = isOwn ? "own-picture" : "picture-full";
  return (
    <video
      ref={useTrack(track)}
      className={isMirrored ? `${name} is-mirrored` : name}
      aria-label={isOwn ? "Kamera kamu" : "Kamera lawan bicara"}
      autoPlay
      playsInline
      muted
    />
  );
}

/** Tombol telepon dan video call di atas chat 1-on-1. */
export function CallButtons({ calls, conversationId }: { calls: Calls; conversationId: string }) {
  const isBusy = useCall(calls) !== undefined;
  if (!calls.isSupported) return null;
  return (
    <div className="call-buttons">
      {(["voice", "video"] as const).map((kind) => (
        <button
          key={kind}
          type="button"
          className="round is-plain"
          title={callNames[kind]}
          aria-label={callNames[kind]}
          onClick={() => calls.start(conversationId, kind)}
          disabled={isBusy}
        >
          <Icon name={kind === "voice" ? "phone" : "video"} />
        </button>
      ))}
    </div>
  );
}
