import { Image, StyleSheet, View } from "react-native";

/** Gambarnya di `modules/calls`, karena notifikasi panggilan juga memakainya. */
const drawables = {
  phone: "call_phone",
  hangUp: "call_hang_up",
  video: "call_video",
  videoOff: "call_video_off",
  microphoneOff: "call_microphone_off",
  switch: "call_switch",
  speaker: "call_speaker",
};

export type IconName =
  keyof typeof drawables | "add" | "microphone" | "play" | "pause" | "download" | "file";

interface IconProps {
  name: IconName;
  color: string;
}

/** Yang sederhana digambar dengan View biasa, jadi tidak perlu modul untuk SVG. */
export function Icon({ name, color }: IconProps) {
  if (name in drawables) {
    const uri = drawables[name as keyof typeof drawables];
    return <Image source={{ uri }} tintColor={color} style={styles.icon} alt="" />;
  }
  const fill = { backgroundColor: color };
  const line = { borderColor: color };
  return (
    <View style={styles.icon} importantForAccessibility="no-hide-descendants">
      {name === "add" && (
        <>
          <View style={[styles.across, fill]} />
          <View style={[styles.across, styles.upright, fill]} />
        </>
      )}
      {name === "microphone" && (
        <>
          <View style={[styles.capsule, fill]} />
          <View style={[styles.arc, line]} />
          <View style={[styles.stem, fill]} />
        </>
      )}
      {name === "play" && <View style={[styles.triangle, { borderLeftColor: color }]} />}
      {name === "pause" && (
        <View style={styles.bars}>
          <View style={[styles.barLine, fill]} />
          <View style={[styles.barLine, fill]} />
        </View>
      )}
      {name === "download" && (
        <>
          <View style={[styles.shaft, fill]} />
          <View style={[styles.arrow, line]} />
        </>
      )}
      {name === "file" && (
        <View style={[styles.page, line]}>
          <View style={[styles.writing, fill]} />
          <View style={[styles.writing, fill]} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  across: { position: "absolute", width: 18, height: 2, borderRadius: 1 },
  upright: { transform: [{ rotate: "90deg" }] },
  capsule: { position: "absolute", top: 2, width: 8, height: 12, borderRadius: 4 },
  arc: {
    position: "absolute",
    top: 9,
    width: 15,
    height: 9,
    borderWidth: 2,
    borderTopWidth: 0,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
  },
  stem: { position: "absolute", top: 17, width: 2, height: 5 },
  triangle: {
    // Digeser sedikit, karena titik berat segitiga ada di sisi kirinya.
    marginLeft: 4,
    borderTopWidth: 8,
    borderBottomWidth: 8,
    borderLeftWidth: 13,
    borderTopColor: "transparent",
    borderBottomColor: "transparent",
  },
  bars: { flexDirection: "row", gap: 5 },
  barLine: { width: 4, height: 16, borderRadius: 1 },
  shaft: { position: "absolute", top: 4, width: 2, height: 15 },
  arrow: {
    position: "absolute",
    top: 8,
    width: 10,
    height: 10,
    borderRightWidth: 2,
    borderBottomWidth: 2,
    transform: [{ rotate: "45deg" }],
  },
  page: {
    width: 17,
    height: 21,
    paddingHorizontal: 3,
    gap: 3,
    borderWidth: 2,
    borderRadius: 3,
    justifyContent: "center",
  },
  writing: { height: 2, borderRadius: 1 },
});
