import { useRouter } from "expo-router";
import { ProfileForm } from "../ProfileForm.tsx";
import { useSession } from "../session.tsx";
import { Screen } from "../ui/Screen.tsx";

export default function ProfileScreen() {
  const { user, setUser } = useSession();
  const router = useRouter();

  return (
    <Screen>
      {user && (
        <ProfileForm
          user={user}
          onSaved={(saved) => {
            setUser(saved);
            router.back();
          }}
        />
      )}
    </Screen>
  );
}
