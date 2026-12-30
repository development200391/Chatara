import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { kunyit, malam, useTheme } from "../theme.ts";
import { Text } from "./Text.tsx";

interface BubbleProps {
  /** Dipakai kolom isian untuk menunjuk balon ini sebagai labelnya. */
  nativeID?: string;
  /** `ask` dari Chatara di kiri, `answer` dari pengguna di kanan. */
  from: "ask" | "answer";
  /** Jawaban yang sudah diterima. */
  done?: boolean;
  children: ReactNode;
}

/** Bentuk balon mengikuti logo: satu sudut lancip di sisi pembicara. */
export function Bubble({ nativeID, from, done = false, children }: BubbleProps) {
  const theme = useTheme();
  const answer = done
    ? { background: kunyit, color: malam }
    : { background: theme.pending, color: theme.text };
  const { background, color } =
    from === "ask" ? { background: theme.ask, color: "#FFFFFF" } : answer;

  return (
    <View style={[bubble.base, bubble[from], { backgroundColor: background }]}>
      <Text nativeID={nativeID} style={[{ color }, done && styles.done]}>
        {children}
      </Text>
    </View>
  );
}

export const bubble = StyleSheet.create({
  base: { maxWidth: "85%", paddingHorizontal: 18, paddingVertical: 10, borderRadius: 22 },
  ask: { alignSelf: "flex-start", borderBottomLeftRadius: 4 },
  answer: { alignSelf: "flex-end", borderBottomRightRadius: 4 },
});

const styles = StyleSheet.create({
  done: { fontWeight: "600" },
});
