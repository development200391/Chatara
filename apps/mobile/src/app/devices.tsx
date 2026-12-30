import { timeAgo } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import type { Device } from "@chatara/shared";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { api } from "../api.ts";
import { useTheme } from "../theme.ts";
import { Button } from "../ui/Button.tsx";
import { Screen } from "../ui/Screen.tsx";
import { Hint, Text } from "../ui/Text.tsx";

export default function DevicesScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [devices, setDevices] = useState<Device[]>();
  const { busy, error, submit } = useSubmit();

  const load = async () => setDevices(await api.listDevices());

  useFocusEffect(
    // biome-ignore lint/correctness/useExhaustiveDependencies: cukup dimuat setiap kali dibuka
    useCallback(() => {
      submit(load);
    }, []),
  );

  function remove(device: Device) {
    const run = () =>
      submit(async () => {
        await api.removeDevice(device.id);
        await load();
      });
    Alert.alert(`Keluarkan ${device.name}?`, "Perangkat itu harus login lagi.", [
      { text: "Batal", style: "cancel" },
      { text: "Keluarkan", style: "destructive", onPress: run },
    ]);
  }

  return (
    <Screen>
      <Button title="Hubungkan perangkat" onPress={() => router.push("/link")} disabled={busy} />
      {error && <Hint isError>{error}</Hint>}
      {devices?.map((device) => (
        <View key={device.id} style={[styles.device, { borderColor: theme.pending }]}>
          <View style={styles.name}>
            <Text style={styles.strong}>{device.name}</Text>
            <Hint>{device.current ? "Perangkat ini" : `Aktif ${timeAgo(device.lastSeenAt)}`}</Hint>
          </View>
          {!device.current && (
            <Button
              kind="link"
              title="Keluarkan"
              accessibilityLabel={`Keluarkan ${device.name}`}
              onPress={() => remove(device)}
              disabled={busy}
            />
          )}
        </View>
      ))}
      {!devices && error && <Button title="Coba lagi" onPress={() => submit(load)} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  device: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  name: { flex: 1 },
  strong: { fontWeight: "600" },
});
