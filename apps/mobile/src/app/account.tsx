import { activityHint } from "@chatara/client-core";
import { useActivitySetting, useSubmit } from "@chatara/client-core/react";
import { formatPhone } from "@chatara/shared";
import { useRouter } from "expo-router";
import { Alert, StyleSheet, View } from "react-native";
import { api } from "../api.ts";
import { useChat } from "../chat/ChatProvider.tsx";
import { LegalLinks } from "../LegalLinks.tsx";
import { PhotoSetting } from "../PhotoSetting.tsx";
import { usePush } from "../push/PushProvider.tsx";
import { openPushSettings } from "../push/settings.ts";
import { useSession } from "../session.tsx";
import { Bubble } from "../ui/Bubble.tsx";
import { Button } from "../ui/Button.tsx";
import { Screen } from "../ui/Screen.tsx";
import { Hint, Title } from "../ui/Text.tsx";

export default function AccountScreen() {
  const { user, setUser, signOut } = useSession();
  const chat = useChat();
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  if (!user) return null;

  const logout = () =>
    submit(async () => {
      await api.logout();
      signOut();
    });

  async function handleLogout() {
    const unsent = (await chat?.store.countUnsent()) ?? 0;
    if (unsent === 0) return logout();
    Alert.alert("Tetap keluar?", `${unsent} pesan belum terkirim dan akan hilang.`, [
      { text: "Batal", style: "cancel" },
      { text: "Keluar", style: "destructive", onPress: logout },
    ]);
  }

  return (
    <Screen>
      <PhotoSetting
        name={user.name ?? ""}
        photo={user.avatarKey}
        onChange={async (avatarKey) => setUser(await api.updateProfile({ avatarKey }))}
      />
      <Title>{user.name}</Title>
      <View style={styles.row}>
        <Bubble from="answer">{formatPhone(user.phone)}</Bubble>
        {user.about && <Bubble from="answer">{user.about}</Bubble>}
      </View>
      {error && <Hint isError>{error}</Hint>}
      <Button title="Ubah profil" onPress={() => router.push("/profile")} disabled={busy} />
      <Button
        kind="quiet"
        title="Perangkat yang masuk"
        onPress={() => router.push("/devices")}
        disabled={busy}
      />
      <Button
        kind="quiet"
        title="Kode pemulihan"
        onPress={() => router.push("/recovery")}
        disabled={busy}
      />
      <PushSetting />
      <ActivitySetting />
      <Button kind="quiet" title="Keluar" onPress={handleLogout} disabled={busy} />
      <Button
        kind="quiet"
        title="Hapus akun"
        onPress={() => router.push("/delete-account")}
        disabled={busy}
      />
      <LegalLinks before="Baca" />
    </Screen>
  );
}

function ActivitySetting() {
  const { isShown, busy, error, toggle } = useActivitySetting(api);
  if (isShown === undefined) return null;
  return (
    <>
      <Button
        kind="quiet"
        title={isShown ? "Sembunyikan status online" : "Perlihatkan status online"}
        onPress={toggle}
        disabled={busy}
      />
      <Hint isError={error !== undefined}>{error ?? activityHint(isShown)}</Hint>
    </>
  );
}

function PushSetting() {
  const { status, busy, error, enable } = usePush();
  if (!status || status === "unavailable") return null;
  return (
    <>
      {status === "on" ? (
        <Button kind="quiet" title="Atur notifikasi" onPress={openPushSettings} />
      ) : (
        <Button kind="quiet" title="Nyalakan notifikasi" onPress={enable} disabled={busy} />
      )}
      {error && <Hint isError>{error}</Hint>}
    </>
  );
}

const styles = StyleSheet.create({
  row: { gap: 10, marginTop: 24, marginBottom: 20 },
});
