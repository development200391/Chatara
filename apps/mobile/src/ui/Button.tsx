import { Pressable, type PressableProps, StyleSheet } from "react-native";
import { useTheme } from "../theme.ts";
import { Text } from "./Text.tsx";

interface ButtonProps extends Omit<PressableProps, "children" | "style"> {
  title: string;
  /** `quiet` untuk pilihan kedua, `link` untuk yang menempel pada tulisan lain. */
  kind?: "main" | "quiet" | "link";
}

export function Button({ title, kind = "main", disabled, ...props }: ButtonProps) {
  const theme = useTheme();
  const isMain = kind === "main";
  const isLink = kind === "link";

  return (
    <Pressable
      {...props}
      accessibilityRole="button"
      disabled={disabled}
      android_ripple={{ color: isMain ? "#FFFFFF33" : theme.pending, foreground: !isMain }}
      style={[
        isLink ? styles.link : styles.button,
        isMain && { backgroundColor: theme.ask },
        disabled && styles.disabled,
      ]}
    >
      <Text
        style={
          isLink
            ? [styles.linkText, { color: theme.textSoft }]
            : [styles.text, isMain && styles.mainText]
        }
      >
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 24,
    // Supaya efek sentuhnya mengikuti sudut yang membulat.
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  text: { fontWeight: "600", textAlign: "center", fontVariant: ["tabular-nums"] },
  mainText: { color: "#FFFFFF" },
  link: { minHeight: 48, justifyContent: "center", paddingHorizontal: 4 },
  linkText: { fontSize: 14, textDecorationLine: "underline" },
  disabled: { opacity: 0.6 },
});
