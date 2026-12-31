import { useSubmit } from "@chatara/client-core/react";
import { type LinkDevice, type LinkQr, linkFromQr } from "@chatara/shared";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, Linking, StyleSheet, View } from "react-native";
import { api } from "../api.ts";
import { useChat } from "../chat/ChatProvider.tsx";
import { Button } from "../ui/Button.tsx";
import { Screen } from "../ui/Screen.tsx";
import { Hint, Text, Title } from "../ui/Text.tsx";

/** Kamera melaporkan QR yang sama berkali-kali setiap detik. */
const REPEAT_MS = 3000;

interface Found {
  link: LinkQr;
  device: LinkDevice;
}

/** Mengizinkan web masuk ke akun ini, dengan memindai kode QR di layarnya. */
export default function LinkScreen() {
  const router = useRouter();
  const keyring = useChat()?.client.keyring;
  const [found, setFound] = useState<Found>();
  const [isDone, setDone] = useState(false);
  const { busy, error, submit } = useSubmit();

  if (!keyring) return null;
  if (!found) return <Scanner onFound={setFound} />;

  const { link, device } = found;
  if (isDone) {
    return (
      <Screen>
        <Title>Berhasil</Title>
        <Text style={styles.gap}>{device.name} sedang masuk ke akunmu.</Text>
        <Button title="Selesai" onPress={() => router.back()} />
      </Screen>
    );
  }
  return (
    <Screen>
      <Title>Izinkan {device.name} masuk?</Title>
      <Text style={styles.gap}>
        Layar itu akan bisa membaca dan mengirim chatmu. Lanjutkan hanya kalau layarnya ada di
        depanmu.
      </Text>
      {error && <Hint isError>{error}</Hint>}
      <Button
        title={busy ? "Memproses" : "Izinkan"}
        onPress={() =>
          submit(async () => {
            await api.approveLink(link.code, await keyring.shareWith(link));
            setDone(true);
          })
        }
        disabled={busy}
      />
      {error ? (
        <Button kind="quiet" title="Pindai lagi" onPress={() => setFound(undefined)} />
      ) : (
        <Button kind="quiet" title="Batal" onPress={() => router.back()} disabled={busy} />
      )}
    </Screen>
  );
}

function Scanner({ onFound }: { onFound: (found: Found) => void }) {
  const [permission, ask, check] = useCameraPermissions();
  const { error, setError, submit } = useSubmit();
  const last = useRef({ text: "", at: 0 });

  // Halaman ini memang dibuka untuk memindai, jadi izinnya langsung ditanyakan.
  const isNew = permission?.status === "undetermined";
  useEffect(() => {
    if (isNew) ask();
  }, [isNew, ask]);

  // Izinnya bisa baru saja dinyalakan di pengaturan HP.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => subscription.remove();
  }, [check]);

  function handleScan(text: string) {
    const now = Date.now();
    if (text === last.current.text && now - last.current.at < REPEAT_MS) return;
    last.current = { text, at: now };

    const link = linkFromQr(text);
    if (link) submit(async () => onFound({ link, device: await api.findLink(link.code) }));
    else setError("Itu bukan kode QR untuk masuk ke Chatara.");
  }

  if (!permission || isNew) return null;
  if (!permission.granted) {
    return (
      <Screen>
        <Text>Chatara butuh kamera untuk memindai kode QR.</Text>
        {permission.canAskAgain ? (
          <Button title="Izinkan kamera" onPress={ask} />
        ) : (
          <>
            <Hint>Izinnya sedang mati. Nyalakan di pengaturan HP.</Hint>
            <Button title="Buka pengaturan" onPress={() => Linking.openSettings()} />
          </>
        )}
      </Screen>
    );
  }
  return (
    <Screen>
      <Text>
        Buka Chatara di komputermu, pilih “Masuk lewat HP dengan kode QR”, lalu arahkan kamera ke
        kodenya.
      </Text>
      <View style={styles.camera}>
        <CameraView
          style={styles.fill}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={({ data }) => handleScan(data)}
          onMountError={() =>
            setError("Kameranya tidak bisa dibuka. Tutup aplikasi lain yang memakainya.")
          }
        />
      </View>
      {error && <Hint isError>{error}</Hint>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { marginTop: 12, marginBottom: 12 },
  camera: {
    width: "100%",
    aspectRatio: 1,
    marginVertical: 20,
    borderRadius: 22,
    overflow: "hidden",
  },
  fill: { flex: 1 },
});
