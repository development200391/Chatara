import { formatCount } from "@chatara/client-core";
import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { kunyit, malam, useTheme } from "../theme.ts";
import { Avatar } from "./Avatar.tsx";
import { Hint, Text } from "./Text.tsx";

interface RowProps {
  id: string;
  title: string;
  photo: string | null;
  detail: string;
  /** Tulisan kecil di pojok kanan atas. */
  note?: string | undefined;
  /** Jumlah pesan yang belum dibaca. */
  unread?: number;
  /** Diisi kalau barisnya untuk dipilih, bukan untuk dibuka. */
  selected?: boolean;
  disabled?: boolean;
  onPress: (id: string) => void;
}

/**
 * Satu orang atau satu chat di dalam daftar. Tidak digambar ulang selama isinya sama, karena
 * daftar chat dibaca lagi setiap ada pesan masuk.
 */
export const Row = memo(function Row({
  id,
  title,
  photo,
  detail,
  note,
  unread = 0,
  selected,
  disabled,
  onPress,
}: RowProps) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole={selected === undefined ? "button" : "checkbox"}
      accessibilityState={selected === undefined ? undefined : { checked: selected }}
      android_ripple={{ color: theme.pending }}
      disabled={disabled}
      onPress={() => onPress(id)}
      style={styles.row}
    >
      <Avatar name={title} photo={photo} />
      <View style={styles.summary}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Hint numberOfLines={1}>{detail}</Hint>
      </View>
      {note && (
        <View style={styles.aside}>
          <Hint>{note}</Hint>
          {unread > 0 && (
            <Text style={styles.unread} accessibilityLabel={`${unread} belum dibaca`}>
              {formatCount(unread)}
            </Text>
          )}
        </View>
      )}
      {selected !== undefined && (
        <View
          style={[
            styles.check,
            { borderColor: theme.line },
            selected && { borderColor: theme.ask, backgroundColor: theme.ask },
          ]}
        >
          {selected && <Text style={styles.checkMark}>✓</Text>}
        </View>
      )}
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
  aside: { alignSelf: "flex-start", alignItems: "flex-end", gap: 2, marginTop: 2 },
  unread: {
    minWidth: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    overflow: "hidden",
    backgroundColor: kunyit,
    color: malam,
    fontSize: 12,
    lineHeight: 22,
    fontWeight: "700",
    textAlign: "center",
  },
  check: {
    width: 26,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderRadius: 13,
  },
  checkMark: { color: "#FFFFFF", fontSize: 14, lineHeight: 20, fontWeight: "700" },
});
