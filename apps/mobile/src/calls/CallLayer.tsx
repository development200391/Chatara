import { type Call, type Calls, describeCall, photoOf, titleOf } from "@chatara/client-core";
import { useCall, useCallStatus } from "@chatara/client-core/react";
import { StatusBar } from "expo-status-bar";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BackHandler, Keyboard, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChat } from "../chat/ChatProvider.tsx";
import type { SqliteStore } from "../chat/store.ts";
import { useStored } from "../chat/useStored.ts";
import { stopVoice } from "../chat/voicePlayer.ts";
import { useSession } from "../session.tsx";
import { malam } from "../theme.ts";
import { useActive } from "../useActive.ts";
import { BAR_HEIGHT, CallBar, IncomingScreen, OngoingScreen, type Partner } from "./CallScreen.tsx";
import { endHere } from "./live.ts";
import { type CallInfo, phone } from "./native.ts";

const CallLayoutContext = createContext({ isCovering: false, barHeight: 0 });

/** Bagian layar yang sedang dipakai panggilan: seluruhnya, atau hanya bilah di atas. */
export const useCallLayout = () => useContext(CallLayoutContext);

/** Panggilan, di atas halaman mana pun yang sedang dibuka. */
export function CallLayer({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const calls = useChat()?.client.calls;
  const call = useCall(calls);
  const { opened, answerOpened, declineOpened } = useOpenedCall(calls, call);
  const { partner, title } = usePartner(call);
  const { isSpeakerOn, setIsSpeakerOn } = useCallEffects(calls, call, title);

  const [minimizedId, setMinimizedId] = useState<string>();
  const isMinimized = call !== undefined && call.id === minimizedId && !opened;
  const isAny = call !== undefined || opened !== undefined;
  const isShown = isAny && !isMinimized;
  const isCovered = useLockScreen(isShown, opened?.id);

  useEffect(() => {
    // Notifikasi panggilan yang sedang berjalan ditekan.
    if (opened) setMinimizedId(undefined);
  }, [opened]);

  useEffect(() => {
    if (!isShown) return;
    Keyboard.dismiss();
    stopVoice();
  }, [isShown]);

  const minimize = async () => {
    if (!call || call.phase === "incoming") return;
    // Di HP yang terkunci, chat di baliknya tidak boleh terlihat.
    if (await phone.unlock().catch(() => false)) setMinimizedId(call.id);
  };
  useBackButton(isShown, minimize);

  const barHeight = isMinimized ? BAR_HEIGHT : 0;
  const layout = useMemo(() => ({ isCovering: isShown, barHeight }), [isShown, barHeight]);

  return (
    <CallLayoutContext value={layout}>
      {call && calls && isMinimized && (
        <MinimizedCall
          call={call}
          calls={calls}
          name={partner.name}
          onOpen={() => setMinimizedId(undefined)}
        />
      )}
      <View
        // Halamannya selalu menyisakan tempat untuk jam dan baterai, padahal itu sudah di bilahnya.
        style={[styles.fill, isMinimized && { marginTop: -insets.top }]}
        importantForAccessibility={isShown ? "no-hide-descendants" : "auto"}
      >
        {children}
      </View>
      {(isShown || isCovered) && (
        <View style={styles.cover}>
          <StatusBar style="light" />
          {call && calls ? (
            <LiveCall
              key={call.id}
              call={call}
              calls={calls}
              partner={partner}
              isSpeakerOn={isSpeakerOn}
              onSpeakerChange={setIsSpeakerOn}
              onMinimize={minimize}
            />
          ) : (
            opened && (
              <IncomingScreen
                partner={{ name: opened.title, photo: null }}
                kind={opened.kind}
                status={opened.status}
                onDecline={declineOpened}
                onAnswer={opened.isAnswered ? undefined : answerOpened}
              />
            )
          )}
        </View>
      )}
    </CallLayoutContext>
  );
}

interface LiveCallProps {
  call: Call;
  calls: Calls;
  partner: Partner;
  isSpeakerOn: boolean;
  onSpeakerChange: (isOn: boolean) => void;
  onMinimize: () => void;
}

function LiveCall(props: LiveCallProps) {
  const { call, calls, partner, ...ongoing } = props;
  const status = useCallStatus(call);
  if (call.phase !== "incoming") {
    return (
      <OngoingScreen call={call} calls={calls} partner={partner} status={status} {...ongoing} />
    );
  }
  return (
    <IncomingScreen
      partner={partner}
      kind={call.kind}
      status={status}
      error={call.error}
      onDecline={calls.hangUp}
      onAnswer={calls.answer}
    />
  );
}

interface MinimizedCallProps {
  call: Call;
  calls: Calls;
  name: string;
  onOpen: () => void;
}

const MinimizedCall = ({ call, calls, name, onOpen }: MinimizedCallProps) => (
  <>
    <StatusBar style="dark" />
    <CallBar name={name} status={useCallStatus(call)} onOpen={onOpen} onEnd={calls.hangUp} />
  </>
);

/** Nama dan foto lawan bicara. `title` kosong selama percakapannya belum dibaca. */
function usePartner(call: Call | undefined): { partner: Partner; title: string | undefined } {
  const { user } = useSession();
  const store = useChat()?.store;
  const id = call?.conversationId;
  const read = useCallback(
    async (from: SqliteStore) => (id ? from.getConversation(id) : undefined),
    [id],
  );
  const conversation = useStored(store, read);
  if (!user || !conversation || conversation.id !== id) {
    return { partner: { name: "", photo: null }, title: undefined };
  }
  const title = titleOf(conversation, user.id);
  return { partner: { name: title, photo: photoOf(conversation, user.id) }, title };
}

const READING_MS = 2500;

/**
 * Panggilan dari notifikasi yang ditekan, selama aplikasinya belum tersambung ke server. Layarnya
 * langsung tampil, dan yang ditekan di sini dikerjakan begitu tersambung.
 */
function useOpenedCall(calls: Calls | undefined, call: Call | undefined) {
  const { user } = useSession();
  const online = useChat()?.online ?? false;
  const [opened, setOpened] = useState(phone.takeOpened);
  const [isOver, setIsOver] = useState(false);

  useEffect(() => {
    const subscription = phone.addListener("onOpen", () => {
      setOpened(phone.takeOpened());
      setIsOver(false);
    });
    return () => subscription.remove();
  }, []);

  const isHere = opened !== null && opened.id === call?.id;
  useEffect(() => {
    if (!isHere) return;
    if (opened?.isAnswered) calls?.answer();
    setOpened(null);
  }, [isHere, opened, calls]);

  // Bisa sudah berakhir sebelum notifikasinya ditekan, jadi server tidak mengabarkannya lagi.
  const patience = user === null ? 0 : online ? 3000 : 20_000;
  useEffect(() => {
    if (!opened) return;
    const timer = setTimeout(
      () => (isOver ? setOpened(null) : setIsOver(true)),
      isOver ? READING_MS : patience,
    );
    return () => clearTimeout(timer);
  }, [opened, isOver, patience]);

  const { kind = "voice", isAnswered = false } = opened ?? {};
  const phase = isOver ? "ended" : isAnswered ? "connecting" : "incoming";
  const status = describeCall({ phase, kind, ending: "Panggilan sudah berakhir" }) ?? "";

  return {
    opened: opened ? { ...opened, status, isAnswered: isAnswered || isOver } : undefined,
    answerOpened() {
      if (!opened) return;
      phone.stopRinging(opened.id);
      setOpened({ ...opened, isAnswered: true });
    },
    declineOpened() {
      if (!opened) return;
      phone.stopRinging(opened.id);
      if (!isOver) endHere(opened.id);
      setOpened(null);
    },
  };
}

/** Dering, pengaturan suara, dan menjaga panggilannya tetap jalan di latar belakang. */
function useCallEffects(
  calls: Calls | undefined,
  call: Call | undefined,
  title: string | undefined,
) {
  const active = useActive();
  const { id, conversationId, kind, phase } = call ?? {};
  const info = useMemo<CallInfo | undefined>(
    () => (id && conversationId && kind && title ? { id, conversationId, kind, title } : undefined),
    [id, conversationId, kind, title],
  );
  const isIncoming = phase === "incoming";
  const isTalking = call?.isReady === true && phase !== "ended";

  useEffect(() => {
    if (info && isIncoming) phone.ring(info, active);
  }, [info, isIncoming, active]);

  useEffect(() => {
    if (!id || !isIncoming) return;
    return () => {
      phone.stopRinging(id);
    };
  }, [id, isIncoming]);

  useEffect(() => {
    if (!info || !isTalking) return;
    phone.start(info).catch(() => {});
    return () => {
      phone.stop();
    };
  }, [info, isTalking]);

  const isWaiting = isTalking && phase === "ringing";
  useEffect(() => {
    if (!isWaiting) return;
    phone.setWaiting(true);
    return () => {
      phone.setWaiting(false);
    };
  }, [isWaiting]);

  // Video call biasanya tidak ditempelkan ke telinga.
  const [chosen, setChosen] = useState<{ id: string | undefined; isOn: boolean }>();
  const isSpeakerOn = chosen && chosen.id === id ? chosen.isOn : kind === "video";
  useEffect(() => {
    if (isTalking) phone.setSpeaker(isSpeakerOn).catch(() => {});
  }, [isTalking, isSpeakerOn]);

  // Android menghentikan kamera aplikasi yang tidak terlihat.
  const isPaused = useRef(false);
  const hasCamera = call?.camera !== undefined;
  useEffect(() => {
    if (!active && hasCamera) {
      isPaused.current = true;
      calls?.toggleCamera();
    } else if (active && isPaused.current) {
      isPaused.current = false;
      if (!hasCamera && isTalking) calls?.toggleCamera();
    }
  }, [calls, active, hasCamera, isTalking]);

  return { isSpeakerOn, setIsSpeakerOn: (isOn: boolean) => setChosen({ id, isOn }) };
}

/**
 * Selama menelepon, layarnya boleh tampil di HP yang terkunci. Setelah ditutup, HP-nya terkunci
 * lagi. Selama menunggu itu, hasilnya `true` dan chat di baliknya tetap ditutupi.
 */
function useLockScreen(isShown: boolean, openedId: string | undefined) {
  const [isCovered, setIsCovered] = useState(false);

  useLayoutEffect(() => {
    // Isi layarnya disembunyikan setiap notifikasinya ditekan, bisa juga di tengah panggilan.
    if (isShown || openedId) phone.reveal();
  }, [isShown, openedId]);

  useLayoutEffect(() => {
    if (!isShown) return;
    return () => {
      setIsCovered(phone.isLocked());
      phone
        .leave()
        .catch(() => {})
        .then(() => setIsCovered(false));
    };
  }, [isShown]);
  return isCovered;
}

function useBackButton(isActive: boolean, onPress: () => void) {
  const latest = useRef(onPress);
  useEffect(() => {
    latest.current = onPress;
  });
  useEffect(() => {
    if (!isActive) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current();
      return true;
    });
    return () => subscription.remove();
  }, [isActive]);
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  cover: { ...StyleSheet.absoluteFill, backgroundColor: malam },
});
