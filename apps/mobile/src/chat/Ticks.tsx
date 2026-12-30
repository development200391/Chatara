import { type Progress, tickMarks } from "@chatara/client-core";
import { StyleSheet } from "react-native";
import { kunyit, malam } from "../theme.ts";
import { Hint } from "../ui/Text.tsx";

export function Ticks({ progress }: { progress: Progress }) {
  const marks = tickMarks[progress];
  return marks && <Hint style={[styles.ticks, progress === "read" && styles.read]}>{marks}</Hint>;
}

const styles = StyleSheet.create({
  ticks: { paddingLeft: 3, paddingRight: 6, fontSize: 12, lineHeight: 16, letterSpacing: -3 },
  read: { borderRadius: 8, backgroundColor: kunyit, color: malam },
});
