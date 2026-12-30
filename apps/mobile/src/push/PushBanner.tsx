import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { pushInvite } from "../storage.ts";
import { useTheme } from "../theme.ts";
import { Button } from "../ui/Button.tsx";
import { Hint } from "../ui/Text.tsx";
import { usePush } from "./PushProvider.tsx";

/** Ajakan menyalakan notifikasi, sampai dinyalakan atau ditutup. */
export function PushBanner() {
  const { status, busy, error, enable } = usePush();
  const { pending, text } = useTheme();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    pushInvite.isClosed().then(
      (closed) => setVisible(!closed),
      () => {},
    );
  }, []);

  if (!visible || status !== "off") return null;

  function close() {
    setVisible(false);
    pushInvite.close().catch(() => {});
  }

  return (
    <View style={[styles.banner, { backgroundColor: pending }]}>
      <Hint style={{ color: text }}>Nyalakan notifikasi supaya tahu saat ada pesan baru.</Hint>
      {error && <Hint isError>{error}</Hint>}
      <View style={styles.actions}>
        <Button kind="link" title="Nyalakan" onPress={enable} disabled={busy} />
        <Button kind="link" title="Nanti" onPress={close} />
      </View>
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
