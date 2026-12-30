import { openDirect, parseOtherPhone } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { formatPhone, type User } from "@chatara/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../api.ts";
import { useChat } from "../chat/ChatProvider.tsx";
import { ContactNotes } from "../contacts/ContactNotes.tsx";
import { useFriends } from "../contacts/useFriends.ts";
import { useSession } from "../session.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Row } from "../ui/Row.tsx";
import { Hint } from "../ui/Text.tsx";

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
  const { busy, error, submit } = useSubmit();
  const friend = useSubmit();

  async function openChat(phone: string, userId?: string) {
    if (!chat) return;
    const id = await openDirect({ ...chat, api, ownId: user.id, phone, userId });
    router.replace(`/chat/${id}`);
  }

  const handleSubmit = () => submit(async () => openChat(parseOtherPhone(value, user.phone)));

  return (
    <FlatList
      data={contacts.access === "granted" ? contacts.friends : undefined}
      keyExtractor={(friend) => friend.user.id}
      renderItem={({ item: { contactName, user: owner } }) => (
        <Row
          id={owner.id}
          title={contactName}
          photo={owner.avatarKey}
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
          <Button kind="quiet" title="Buat grup" onPress={() => router.push("/new-group")} />
          <ContactNotes {...contacts} />
          {friend.error && <Hint isError>{friend.error}</Hint>}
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

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 8 },
});
