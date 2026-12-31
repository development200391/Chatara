import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../theme.ts";
import { Hint } from "./Text.tsx";

interface BannerProps {
  text: string;
  error?: string | undefined;
  /** Tombol-tombolnya. */
  children: ReactNode;
}

/** Ajakan di atas daftar chat. */
export function Banner({ text, error, children }: BannerProps) {
  const theme = useTheme();
  return (
    <View style={[styles.banner, { backgroundColor: theme.pending }]}>
      <Hint style={{ color: theme.text }}>{text}</Hint>
      {error && <Hint isError>{error}</Hint>}
      <View style={styles.actions}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    marginHorizontal: 16,
    marginVertical: 4,
    paddingHorizontal: 14,
    paddingTop: 10,
    borderRadius: 14,
  },
  actions: { flexDirection: "row", gap: 20, marginLeft: -4 },
});
