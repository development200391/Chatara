import { initialOf } from "@chatara/client-core";
import { AVATAR_MAX } from "@chatara/shared";
import { Image, StyleSheet, View } from "react-native";
import { useChat } from "../chat/ChatProvider.tsx";
import { useFile } from "../chat/useFile.ts";
import { useTheme } from "../theme.ts";
import { Text } from "./Text.tsx";

interface AvatarProps {
  name: string;
  /** ID filenya, atau `null` kalau tidak punya foto. */
  photo: string | null;
  size?: number;
}

/** Hiasan saja, jadi tidak dibacakan. Namanya selalu tertulis di sebelahnya. */
export function Avatar({ name, photo, size = 44 }: AvatarProps) {
  const { ask } = useTheme();
  const isReady = useChat() !== undefined;
  const shape = {
    width: size,
    height: size,
    borderRadius: size / 2,
    borderBottomLeftRadius: size / 11,
  };
  const letter = { fontSize: size * 0.36, lineHeight: size * 0.55 };
  return (
    <View
      style={[styles.avatar, shape, { backgroundColor: ask }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={[styles.letter, letter]}>{initialOf(name)}</Text>
      {photo && isReady && <Photo key={photo} id={photo} />}
    </View>
  );
}

/** Menutupi hurufnya begitu fotonya ada di HP ini. */
function Photo({ id }: { id: string }) {
  // Ukuran persisnya tidak diketahui.
  const { local } = useFile({ id, size: AVATAR_MAX }, { isAutomatic: true });
  // Dibuka sebesar tampilannya saja, supaya daftar yang panjang tidak menghabiskan memori.
  return local && <Image source={{ uri: local.uri }} style={styles.photo} resizeMethod="resize" />;
}

const styles = StyleSheet.create({
  avatar: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  letter: { color: "#FFFFFF", fontWeight: "700" },
  photo: { ...StyleSheet.absoluteFill, backgroundColor: "#FFFFFF" },
});
