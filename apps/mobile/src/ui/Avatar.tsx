import { initialOf } from "@chatara/client-core";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../theme.ts";
import { Text } from "./Text.tsx";

/** Hiasan saja, jadi tidak dibacakan. Namanya selalu tertulis di sebelahnya. */
export function Avatar({ name }: { name: string }) {
  const { ask } = useTheme();
  return (
    <View
      style={[styles.avatar, { backgroundColor: ask }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={styles.letter}>{initialOf(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 22,
    borderBottomLeftRadius: 4,
  },
  letter: { color: "#FFFFFF", fontWeight: "700" },
});
