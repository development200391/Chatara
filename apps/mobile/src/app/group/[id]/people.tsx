import { currentMembers } from "@chatara/client-core";
import { useLocalSearchParams, useRouter } from "expo-router";
import { api } from "../../../api.ts";
import { PeoplePicker } from "../../../groups/PeoplePicker.tsx";
import { useGroup } from "../../../groups/useGroup.ts";
import { useSession } from "../../../session.tsx";

export default function AddPeopleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const router = useRouter();
  const { group, change, busy, error, setError } = useGroup(id);

  function add(userIds: string[]) {
    if (userIds.length === 0) {
      setError("Pilih minimal satu orang.");
      return;
    }
    change(
      () => api.addMembers(id, userIds),
      () => router.back(),
    );
  }

  return (
    user &&
    group && (
      <PeoplePicker
        user={user}
        memberIds={currentMembers(group).map((member) => member.id)}
        submitTitle={busy ? "Menambahkan" : "Tambahkan"}
        busy={busy}
        error={error}
        onSubmit={add}
      />
    )
  );
}
