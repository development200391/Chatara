import { currentMembers } from "@chatara/client-core";
import type { User } from "@chatara/shared";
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

  function add(chosen: User[]) {
    if (chosen.length === 0) {
      setError("Pilih minimal satu orang.");
      return;
    }
    change(
      () =>
        api.addMembers(
          id,
          chosen.map((person) => person.id),
        ),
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
