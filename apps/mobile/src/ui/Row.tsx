import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../theme.ts";
import { Avatar } from "./Avatar.tsx";
import { Hint, Text } from "./Text.tsx";

interface RowProps {
  id: string;
  title: string;
  detail: string;
  /** Tulisan kecil di pojok kanan atas. */
  time?: string | undefined;
  disabled?: boolean;
  onPress: (id: string) => void;
}

/**
 * Satu orang atau satu chat di dalam daftar. Tidak digambar ulang selama isinya sama, karena
 * daftar chat dibaca lagi setiap ada pesan masuk.
 */
export const Row = memo(function Row({ id, title, detail, time, disabled, onPress }: RowProps) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      android_ripple={{ color: theme.pending }}
      disabled={disabled}
      onPress={() => onPress(id)}
      style={styles.row}
    >
      <Avatar name={title} />
      <View style={styles.summary}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Hint numberOfLines={1}>{detail}</Hint>
      </View>
      {time && <Hint style={styles.time}>{time}</Hint>}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  summary: { flex: 1 },
  title: { fontWeight: "600" },
  time: { alignSelf: "flex-start", marginTop: 2 },
});
