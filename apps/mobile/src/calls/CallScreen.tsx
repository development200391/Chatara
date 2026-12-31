import type { Call, Calls } from "@chatara/client-core";
import type { CallKind } from "@chatara/shared";
import { useKeepAwake } from "expo-keep-awake";
import { type ReactNode, useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MediaStream, RTCView } from "react-native-webrtc";
import { kunyit, malam } from "../theme.ts";
import { Avatar } from "../ui/Avatar.tsx";
import { Icon, type IconName } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { hasOtherCamera } from "./media.ts";

const danger = "#C8322A";
const AVATAR = 128;
/** Belum termasuk tempat untuk jam dan baterai di atasnya. */
export const BAR_HEIGHT = 48;

export interface Partner {
  name: string;
  photo: string | null;
}

interface FrameProps {
  partner: Partner;
  status: string;
  /** Balon yang membesar di belakang fotonya, selama menunggu diangkat. */
  isWaiting?: boolean;
  camera?: MediaStreamTrack | undefined;
  picture?: MediaStreamTrack | undefined;
  error?: string | undefined;
  onMinimize?: (() => void) | undefined;
  /** Tombol-tombolnya. */
  children: ReactNode;
}

/** Selalu gelap, supaya gambarnya menonjol. */
function Frame(props: FrameProps) {
  const { partner, status, isWaiting, camera, picture, error, onMinimize, children } = props;
  const insets = useSafeAreaInsets();
  const who = (
    <View style={picture ? styles.whoSmall : styles.who}>
      <Text
        accessibilityRole="header"
        numberOfLines={2}
        style={picture ? styles.bold : styles.name}
      >
        {partner.name}
      </Text>
      <Text accessibilityLiveRegion="polite" style={styles.status}>
        {status}
      </Text>
    </View>
  );

  return (
    <View style={[styles.frame, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        {onMinimize && (
          <Pressable onPress={onMinimize} accessibilityRole="button" style={styles.minimize}>
            <Text style={styles.minimizeText}>Kecilkan</Text>
          </Pressable>
        )}
        {picture && who}
      </View>
      <View style={styles.stage}>
        {picture ? (
          <Picture track={picture} label="Kamera lawan bicara" style={styles.picture} />
        ) : (
          <>
            <View>
              {isWaiting && <Waves />}
              {/* Namanya baru ada setelah percakapannya dibaca, hanya sekejap. */}
              {partner.name ? (
                <Avatar {...partner} size={AVATAR} />
              ) : (
                <View style={styles.noAvatar} />
              )}
            </View>
            {who}
          </>
        )}
        {camera && <Picture track={camera} label="Kamera kamu" isOwn style={styles.ownPicture} />}
      </View>
      {error && (
        <Text accessibilityLiveRegion="assertive" style={styles.error}>
          {error}
        </Text>
      )}
      <View style={styles.controls}>{children}</View>
    </View>
  );
}

interface IncomingScreenProps {
  partner: Partner;
  status: string;
  kind: CallKind;
  error?: string | undefined;
  onDecline: () => void;
  /** Tanpa ini, panggilannya sedang diangkat atau sudah berakhir. */
  onAnswer?: (() => void) | undefined;
}

export function IncomingScreen(props: IncomingScreenProps) {
  const { partner, status, kind, error, onDecline, onAnswer } = props;
  const closeLabel = onAnswer ? "Tolak" : "Tutup";
  useKeepAwake();
  return (
    <Frame partner={partner} status={status} error={error} isWaiting>
      <View style={styles.choice}>
        <RoundButton icon="hangUp" label={closeLabel} color={danger} onPress={onDecline} />
        <Text style={styles.choiceText}>{closeLabel}</Text>
      </View>
      {onAnswer && (
        <View style={styles.choice}>
          <RoundButton
            icon={kind === "video" ? "video" : "phone"}
            label="Angkat"
            color={kunyit}
            iconColor={malam}
            onPress={onAnswer}
          />
          <Text style={styles.choiceText}>Angkat</Text>
        </View>
      )}
    </Frame>
  );
}

interface OngoingScreenProps {
  call: Call;
  calls: Calls;
  partner: Partner;
  status: string;
  isSpeakerOn: boolean;
  onSpeakerChange: (isOn: boolean) => void;
  onMinimize: (() => void) | undefined;
}

export function OngoingScreen(props: OngoingScreenProps) {
  const { call, calls, partner, status, isSpeakerOn, onSpeakerChange, onMinimize } = props;
  const { phase, camera, picture, isReady, isMuted, error } = call;
  const isEnded = phase === "ended";
  const canControl = isReady && !isEnded;
  const canSwitch = useOtherCamera(camera);

  return (
    <Frame
      partner={partner}
      status={status}
      isWaiting={phase === "ringing" || phase === "connecting"}
      camera={camera}
      picture={picture}
      error={error}
      onMinimize={onMinimize}
    >
      {(camera || picture) && <KeepAwake />}
      <Toggle
        icon={isMuted ? "microphoneOff" : "microphone"}
        label="Matikan mikrofon"
        isOn={isMuted}
        onPress={calls.toggleMute}
        disabled={!canControl}
      />
      <Toggle
        icon={camera ? "video" : "videoOff"}
        label="Nyalakan kamera"
        isOn={camera !== undefined}
        onPress={calls.toggleCamera}
        disabled={!canControl}
      />
      {camera && canSwitch && (
        <RoundButton icon="switch" label="Ganti kamera" onPress={calls.switchCamera} />
      )}
      <Toggle
        icon="speaker"
        label="Pengeras suara"
        isOn={isSpeakerOn}
        onPress={() => onSpeakerChange(!isSpeakerOn)}
        disabled={!canControl}
      />
      <RoundButton
        icon="hangUp"
        label={isEnded ? "Tutup" : "Akhiri panggilan"}
        color={danger}
        onPress={calls.hangUp}
      />
    </Frame>
  );
}

/** Layar yang mati menghentikan kameranya. */
function KeepAwake() {
  useKeepAwake();
  return null;
}

function useOtherCamera(camera: MediaStreamTrack | undefined) {
  const [hasOther, setHasOther] = useState(false);
  const isOn = camera !== undefined;
  useEffect(() => {
    if (isOn) hasOtherCamera().then(setHasOther, () => {});
  }, [isOn]);
  return hasOther;
}

interface PictureProps {
  track: MediaStreamTrack;
  label: string;
  isOwn?: boolean;
  style: object;
}

function Picture({ track, label, isOwn = false, style }: PictureProps) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const stream = new MediaStream([track as never]);
    setUrl(stream.toURL());
    return () => stream.release(false);
  }, [track]);

  return (
    <View accessible accessibilityLabel={label} style={style}>
      {url && (
        <RTCView
          streamURL={url}
          objectFit={isOwn ? "cover" : "contain"}
          mirror={isOwn && track.getSettings().facingMode !== "environment"}
          zOrder={isOwn ? 1 : 0}
          style={styles.fill}
        />
      )}
    </View>
  );
}

function Waves() {
  const [isStill, setIsStill] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setIsStill, () => {});
  }, []);
  if (isStill) return <View style={styles.wave} />;
  return (
    <>
      <Wave />
      <Wave delay={1200} />
    </>
  );
}

function Wave({ delay = 0 }: { delay?: number }) {
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const grow = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 2400,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    const timer = setTimeout(() => grow.start(), delay);
    return () => {
      clearTimeout(timer);
      grow.stop();
    };
  }, [progress, delay]);

  const opacity = progress.interpolate({ inputRange: [0, 0.01, 1], outputRange: [0, 0.9, 0] });
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] });
  return <Animated.View style={[styles.wave, { opacity, transform: [{ scale }] }]} />;
}

interface RoundButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  color?: string;
  iconColor?: string;
  disabled?: boolean;
  /** Untuk tombol yang bisa menyala dan mati. */
  isOn?: boolean;
}

const Toggle = ({ isOn, ...props }: RoundButtonProps & { isOn: boolean }) => (
  <RoundButton
    {...props}
    isOn={isOn}
    color={isOn ? "#FFFFFF" : "#3A2033"}
    iconColor={isOn ? malam : "#FFFFFF"}
  />
);

function RoundButton(props: RoundButtonProps) {
  const { icon, label, onPress, color = "#3A2033", iconColor = "#FFFFFF" } = props;
  const { disabled = false, isOn } = props;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={isOn === undefined ? "button" : "togglebutton"}
      accessibilityLabel={label}
      accessibilityState={{ disabled, ...(isOn !== undefined && { checked: isOn }) }}
      android_ripple={{ color: `${iconColor}33`, foreground: true }}
      style={[styles.round, { backgroundColor: color }, disabled && styles.disabled]}
    >
      <Icon name={icon} color={iconColor} />
    </Pressable>
  );
}

interface CallBarProps {
  name: string;
  status: string;
  onOpen: () => void;
  onEnd: () => void;
}

/** Layar panggilan yang sedang dikecilkan. */
export function CallBar({ name, status, onOpen, onEnd }: CallBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top }]}>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityHint="Membuka layar panggilan"
        style={styles.barText}
      >
        <Text numberOfLines={1} style={styles.barStatus}>
          <Text style={styles.barName}>{name}</Text> {status}
        </Text>
      </Pressable>
      <Pressable onPress={onEnd} accessibilityRole="button" style={styles.barButton}>
        <Text style={styles.barEnd}>Akhiri</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bold: { color: "#FFFFFF", fontWeight: "700" },
  frame: { flex: 1, backgroundColor: malam },
  header: {
    minHeight: 64,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  },
  minimize: { minHeight: 48, justifyContent: "center" },
  minimizeText: { color: "#FFFFFF", fontSize: 14, textDecorationLine: "underline" },
  who: { maxWidth: "100%", alignItems: "center" },
  whoSmall: { flex: 1, alignItems: "flex-end" },
  name: { color: "#FFFFFF", fontSize: 28, lineHeight: 34, fontWeight: "700", textAlign: "center" },
  status: { color: "#C9B3C2", fontVariant: ["tabular-nums"], textAlign: "center" },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", gap: 32, padding: 16 },
  noAvatar: { width: AVATAR, height: AVATAR },
  // Bentuknya sama dengan fotonya.
  wave: {
    ...StyleSheet.absoluteFill,
    borderWidth: 2,
    borderColor: kunyit,
    borderRadius: AVATAR / 2,
    borderBottomLeftRadius: AVATAR / 11,
  },
  picture: { ...StyleSheet.absoluteFill },
  ownPicture: { position: "absolute", right: 16, bottom: 0, width: 108, height: 160 },
  error: {
    marginHorizontal: 16,
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 14,
    overflow: "hidden",
    alignSelf: "center",
    backgroundColor: kunyit,
    color: malam,
    fontSize: 14,
    lineHeight: 21,
  },
  controls: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 24,
  },
  choice: { alignItems: "center", gap: 8, minWidth: 128 },
  choiceText: { color: "#FFFFFF", fontSize: 14 },
  round: {
    width: 56,
    height: 56,
    borderRadius: 28,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.6 },
  bar: {
    zIndex: 1,
    flexDirection: "row",
    gap: 16,
    paddingHorizontal: 16,
    backgroundColor: kunyit,
  },
  barText: { flex: 1, height: BAR_HEIGHT, justifyContent: "center" },
  barStatus: { color: malam, fontVariant: ["tabular-nums"] },
  barName: { color: malam, fontWeight: "700" },
  barButton: { height: BAR_HEIGHT, justifyContent: "center" },
  barEnd: { color: malam, fontWeight: "600", textDecorationLine: "underline" },
});
