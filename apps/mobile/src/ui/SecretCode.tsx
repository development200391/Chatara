import { StyleSheet } from "react-native";
import { useTheme } from "../theme.ts";
import { Text } from "./Text.tsx";

/** Kode yang disalin atau dicocokkan huruf demi huruf. */
export function SecretCode({ children }: { children: string }) {
  const { pending } = useTheme();
  return (
    <Text selectable style={[styles.code, { backgroundColor: pending }]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  code: {
    marginVertical: 20,
    padding: 18,
    borderRadius: 22,
    fontFamily: "monospace",
    fontSize: 18,
    lineHeight: 32,
    textAlign: "center",
  },
});
