import { openDirect } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { formatPhone, normalizePhone, type User } from "@chatara/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Linking, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../api.ts";
import { useChat } from "../chat/ChatProvider.tsx";
import { useFriends } from "../contacts/useFriends.ts";
import { useSession } from "../session.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Row } from "../ui/Row.tsx";
import { Hint, Text } from "../ui/Text.tsx";

export default function NewChatScreen() {
  const { user } = useSession();
  return user && <NewChat user={user} />;
}

function NewChat({ user }: { user: User }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const chat = useChat();
  const contacts = useFriends(user);
  const [value, setValue] = useState("");
  const { busy, error, setError, submit } = useSubmit();
  const friend = useSubmit();

  async function openChat(phone: string, userId?: string) {
    if (!chat) return;
    const id = await openDirect({ ...chat, api, ownId: user.id, phone, userId });
    router.replace(`/chat/${id}`);
  }

  function handleSubmit() {
    const phone = normalizePhone(value);
    if (!phone) {
      setError("Nomornya belum benar. Contoh: 0812 3456 7890.");
      return;
    }
    if (phone === user.phone) {
      setError("Itu nomormu sendiri.");
      return;
    }
    submit(() => openChat(phone));
  }

  return (
    <FlatList
      data={contacts.access === "granted" ? contacts.friends : undefined}
      keyExtractor={(friend) => friend.user.id}
      renderItem={({ item: { contactName, user: owner } }) => (
        <Row
          id={owner.id}
          title={contactName}
          detail={formatPhone(owner.phone)}
          disabled={friend.busy}
          onPress={() => friend.submit(() => openChat(owner.phone, owner.id))}
        />
      )}
      ListHeaderComponent={
        <View style={styles.header}>
          <Field
            question="Mau chat dengan nomor berapa?"
            error={error}
            keyboardType="phone-pad"
            autoComplete="off"
            placeholder="0812 3456 7890"
            value={value}
            onChangeText={setValue}
            onSubmitEditing={handleSubmit}
            submitBehavior="submit"
          />
          <Button title={busy ? "Mencari" : "Mulai chat"} onPress={handleSubmit} disabled={busy} />
          <ContactNotes {...contacts} openError={friend.error} />
        </View>
      }
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshing={contacts.refreshing}
      onRefresh={contacts.access === "granted" ? contacts.refresh : undefined}
    />
  );
}

interface ContactNotesProps extends ReturnType<typeof useFriends> {
  /** Kenapa chat dengan teman yang baru diketuk gagal dibuka. */
  openError: string | undefined;
}

/** Judul daftar teman, dan penjelasannya selama daftarnya belum bisa ditampilkan. */
function ContactNotes({ access, friends, error, openError, allow, refresh }: ContactNotesProps) {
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
      {openError && !error && <Hint isError>{openError}</Hint>}
      {access === "granted" && !error && !friends && <Hint>Mencari temanmu</Hint>}
      {access === "granted" && !error && friends?.length === 0 && (
        <Hint>Belum ada kontakmu yang memakai Chatara.</Hint>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 8 },
  contacts: { marginTop: 32 },
  title: { fontWeight: "700", marginBottom: 4 },
});
