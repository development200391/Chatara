import { useSubmit } from "@chatara/client-core/react";
import { formatPhone } from "@chatara/shared";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { api } from "../api.ts";
import { useSession } from "../session.tsx";
import { Bubble } from "../ui/Bubble.tsx";
import { Button } from "../ui/Button.tsx";
import { Screen } from "../ui/Screen.tsx";
import { Hint, Title } from "../ui/Text.tsx";

export default function AccountScreen() {
  const { user, setUser } = useSession();
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  if (!user) return null;

  async function handleLogout() {
    await api.logout();
    setUser(null);
  }

  return (
    <Screen>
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
      <Button kind="quiet" title="Keluar" onPress={() => submit(handleLogout)} disabled={busy} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { gap: 10, marginTop: 24, marginBottom: 20 },
});
