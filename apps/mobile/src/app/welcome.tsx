import { StyleSheet } from "react-native";
import { ProfileForm } from "../ProfileForm.tsx";
import { useSession } from "../session.tsx";
import { Logo, Screen } from "../ui/Screen.tsx";
import { Title } from "../ui/Text.tsx";

/** Setelah pertama kali masuk. Namanya wajib diisi dulu. */
export default function WelcomeScreen() {
  const { user, setUser } = useSession();

  return (
    <Screen>
      <Logo />
      <Title style={styles.title}>Kenalan dulu</Title>
      {user && <ProfileForm user={user} onSaved={setUser} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { marginBottom: 24 },
});
