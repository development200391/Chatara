import { useSubmit } from "@chatara/client-core/react";
import { StyleSheet, View } from "react-native";
import { useChat } from "./chat/ChatProvider.tsx";
import { pickAvatar } from "./chat/prepare.ts";
import { Avatar } from "./ui/Avatar.tsx";
import { Button } from "./ui/Button.tsx";
import { Hint } from "./ui/Text.tsx";

interface PhotoSettingProps {
  name: string;
  photo: string | null;
  /** Menyimpannya di server. `null` berarti fotonya dihapus. */
  onChange: (photo: string | null) => Promise<void>;
}

/** Foto profil atau foto grup, dengan tombol untuk menggantinya. */
export function PhotoSetting({ name, photo, onChange }: PhotoSettingProps) {
  const chat = useChat();
  const { busy, error, submit } = useSubmit();

  const change = () =>
    submit(async () => {
      const picked = await pickAvatar();
      if (!picked || !chat) return;
      await chat.files.adoptPhoto(picked.id, picked.uri);
      await chat.client.uploadPhoto(picked, onChange);
    });

  return (
    <>
      <View style={styles.row}>
        <Avatar name={name} photo={photo} size={96} />
        <View>
          <Button
            kind="link"
            title={busy ? "Menyimpan" : photo ? "Ganti foto" : "Tambah foto"}
            onPress={change}
            disabled={busy}
          />
          {photo && (
            <Button
              kind="link"
              title="Hapus foto"
              onPress={() => submit(() => onChange(null))}
              disabled={busy}
            />
          )}
        </View>
      </View>
      {error && (
        <Hint isError style={styles.error}>
          {error}
        </Hint>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 16, marginBottom: 12 },
  error: { marginBottom: 12 },
});
