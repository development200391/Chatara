import type { Quote } from "@chatara/client-core";
import { StyleSheet, View } from "react-native";
import { kunyit } from "../theme.ts";
import { Hint } from "../ui/Text.tsx";

/** Cuplikan pesan yang dibalas. */
export const QuoteText = ({ sender, text }: Quote) => (
  <View style={styles.quote}>
    {sender && (
      <Hint style={styles.sender} numberOfLines={1}>
        {sender}
      </Hint>
    )}
    <Hint numberOfLines={1}>{text}</Hint>
  </View>
);

const styles = StyleSheet.create({
  quote: { flexShrink: 1, paddingHorizontal: 10, borderLeftWidth: 3, borderLeftColor: kunyit },
  sender: { fontWeight: "600" },
});
