import { useHeaderHeight } from "expo-router/react-navigation";
import type { ReactNode } from "react";
import { Image, KeyboardAvoidingView, ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import logoDark from "../../../../assets/logo/png/logo-dark-704.png";
import logoLight from "../../../../assets/logo/png/logo-light-704.png";
import { useDark, useTheme } from "../theme.ts";

/** Halaman yang bisa digulir, dan naik saat keyboard muncul. */
export function Screen({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { bg } = useTheme();
  const headerHeight = useHeaderHeight();
  // Tanpa bilah judul, isi halaman tidak boleh lewat di belakang jam dan ikon status.
  const paddingTop = headerHeight === 0 ? insets.top : 0;

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
      style={[styles.fill, { backgroundColor: bg, paddingTop }]}
    >
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Untuk halaman sebelum masuk, yang tidak punya bilah judul. */
export function Logo() {
  return (
    <Image
      source={useDark() ? logoDark : logoLight}
      accessibilityLabel="Chatara"
      style={styles.logo}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: 24 },
  logo: { width: 176, height: 40.25, marginLeft: -3, marginVertical: 40 },
});
