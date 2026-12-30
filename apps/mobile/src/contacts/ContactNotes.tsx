import { Linking, StyleSheet, View } from "react-native";
import { Button } from "../ui/Button.tsx";
import { Hint, Text } from "../ui/Text.tsx";
import type { Contacts } from "./useFriends.ts";

/** Judul daftar teman, dan penjelasannya selama daftarnya belum bisa ditampilkan. */
export function ContactNotes({ access, friends, error, allow, refresh }: Contacts) {
  if (!access) return null;
  return (
    <View style={styles.contacts}>
      <Text style={styles.title} accessibilityRole="header">
        Teman dari kontak
      </Text>
      {access === "ask" && (
        <>
          <Hint>
            Nomor di kontakmu dikirim ke server Chatara untuk dicocokkan, lalu tidak disimpan.
          </Hint>
          <Button kind="quiet" title="Cari dari kontak" onPress={allow} />
        </>
      )}
      {access === "blocked" && (
        <>
          <Hint>Izin kontak sedang mati. Nyalakan di pengaturan HP untuk mencari temanmu.</Hint>
          <Button kind="quiet" title="Buka pengaturan" onPress={() => Linking.openSettings()} />
        </>
      )}
      {access === "granted" && error && (
        <>
          <Hint isError>{error}</Hint>
          <Button kind="link" title="Coba lagi" onPress={refresh} />
        </>
      )}
      {access === "granted" && !error && !friends && <Hint>Mencari temanmu</Hint>}
      {access === "granted" && !error && friends?.length === 0 && (
        <Hint>Belum ada kontakmu yang memakai Chatara.</Hint>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  contacts: { marginTop: 32 },
  title: { fontWeight: "700", marginBottom: 4 },
});
