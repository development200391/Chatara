import { StyleSheet, Text, useColorScheme, View } from "react-native";
import { useHealth } from "../useHealth.ts";

const answers = {
  ok: "Terhubung ke server",
  degraded: "Server jalan, tetapi database atau Redis belum menyala",
  down: "Tidak bisa terhubung ke server",
};

/** Sementara, sampai ada halaman login: memastikan aplikasi bisa menghubungi server. */
export default function HomeScreen() {
  const health = useHealth();
  const dark = useColorScheme() === "dark";
  const color = dark ? "#FFFFFF" : "#1F0A1A";

  return (
    <View style={[styles.screen, { backgroundColor: dark ? "#1F0A1A" : "#FFFFFF" }]}>
      <Text style={[styles.title, { color }]}>Chatara</Text>
      {health !== undefined && (
        <Text style={[styles.status, { color }]} accessibilityLiveRegion="polite">
          {answers[health?.status ?? "down"]}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 },
  title: { fontSize: 32, fontWeight: "700" },
  status: { fontSize: 16, textAlign: "center" },
});
