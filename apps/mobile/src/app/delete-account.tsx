import { deletionNotes, isOwnPhone } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { api } from "../api.ts";
import { useSession } from "../session.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Screen } from "../ui/Screen.tsx";
import { Text } from "../ui/Text.tsx";

export default function DeleteAccountScreen() {
  const { user, signOut } = useSession();
  const [value, setValue] = useState("");
  const { busy, error, setError, submit } = useSubmit();
  if (!user) return null;

  function handleSubmit(phone: string) {
    if (!isOwnPhone(value, phone)) {
      setError("Nomornya tidak sama dengan nomor akun ini.");
      return;
    }
    submit(async () => {
      await api.deleteAccount();
      signOut();
    });
  }

  return (
    <Screen>
      <Text>Setelah dihapus, akunmu tidak bisa dikembalikan.</Text>
      <View style={styles.notes}>
        {deletionNotes.map((note) => (
          <View key={note} style={styles.note}>
            <Text>•</Text>
            <Text style={styles.noteText}>{note}</Text>
          </View>
        ))}
      </View>
      <Field
        question="Tulis nomor HP-mu untuk melanjutkan."
        error={error}
        keyboardType="phone-pad"
        autoComplete="off"
        value={value}
        onChangeText={setValue}
      />
      <Button
        title={busy ? "Menghapus" : "Hapus akun selamanya"}
        onPress={() => handleSubmit(user.phone)}
        disabled={busy}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  notes: { gap: 6, marginTop: 12, marginBottom: 24 },
  note: { flexDirection: "row", gap: 8 },
  noteText: { flex: 1 },
});
