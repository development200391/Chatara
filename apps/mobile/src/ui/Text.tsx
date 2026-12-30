import { Text as NativeText, StyleSheet, type TextProps } from "react-native";
import { fontFamily, useTheme } from "../theme.ts";

export function Text({ style, ...props }: TextProps) {
  const { text } = useTheme();
  return <NativeText {...props} style={[styles.text, { color: text }, style]} />;
}

export function Title(props: TextProps) {
  return <Text accessibilityRole="header" {...props} style={[styles.title, props.style]} />;
}

/** Tulisan kecil di bawah kolom isian. Pesan gagal langsung dibacakan pembaca layar. */
export function Hint({ isError = false, style, ...props }: TextProps & { isError?: boolean }) {
  const theme = useTheme();
  return (
    <Text
      {...props}
      accessibilityLiveRegion={isError ? "polite" : "none"}
      style={[
        styles.hint,
        { color: isError ? theme.error : theme.textSoft },
        isError && styles.strong,
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  text: { fontFamily, fontSize: 16, lineHeight: 24 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: -0.5 },
  hint: { fontSize: 14, lineHeight: 21 },
  strong: { fontWeight: "600" },
});
