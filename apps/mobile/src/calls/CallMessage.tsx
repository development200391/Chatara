import {
  type Calls,
  callNames,
  callRecordOf,
  formatTime,
  type LocalMessage,
} from "@chatara/client-core";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../theme.ts";
import { bubble } from "../ui/Bubble.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Hint, Text } from "../ui/Text.tsx";

interface CallMessageProps {
  message: LocalMessage;
  calls: Calls;
  ownId: string;
  canCall: boolean;
}

/** Catatan panggilan. Menekannya langsung menelepon lagi. */
export function CallMessage({ message, calls, ownId, canCall }: CallMessageProps) {
  const theme = useTheme();
  const record = callRecordOf(message, ownId);
  const { conversationId, createdAt, senderId } = message;
  const { kind = "voice", text = "Panggilan", isMissed = false } = record ?? {};
  const own = senderId === ownId;
  const color = own ? "#FFFFFF" : isMissed ? theme.error : theme.text;
  return (
    <View style={[styles.message, own ? styles.own : styles.other]}>
      <Pressable
        onPress={() => calls.start(conversationId, kind)}
        disabled={!canCall}
        accessibilityRole="button"
        accessibilityHint={`${callNames[kind]} lagi`}
        style={[
          styles.bubble,
          own ? bubble.answer : bubble.ask,
          { backgroundColor: own ? theme.ask : theme.pending },
        ]}
      >
        <Icon name={kind === "video" ? "video" : "phone"} color={color} />
        <Text style={[styles.text, { color }]}>{text}</Text>
      </Pressable>
      <Hint style={styles.time}>{formatTime(createdAt)}</Hint>
    </View>
  );
}

const styles = StyleSheet.create({
  message: { maxWidth: "85%", marginVertical: 4 },
  own: { alignSelf: "flex-end", alignItems: "flex-end" },
  other: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubble: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 22,
  },
  text: { flexShrink: 1, fontWeight: "600", fontVariant: ["tabular-nums"] },
  time: { paddingHorizontal: 4, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] },
});
