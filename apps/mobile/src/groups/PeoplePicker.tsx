import { peopleFrom } from "@chatara/client-core";
import { usePeople } from "@chatara/client-core/react";
import { formatPhone, type User } from "@chatara/shared";
import { useHeaderHeight } from "expo-router/react-navigation";
import type { ReactNode } from "react";
import { FlatList, KeyboardAvoidingView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../api.ts";
import { useChat } from "../chat/ChatProvider.tsx";
import { listChats, useStored } from "../chat/useStored.ts";
import { ContactNotes } from "../contacts/ContactNotes.tsx";
import { useFriends } from "../contacts/useFriends.ts";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Row } from "../ui/Row.tsx";
import { Hint } from "../ui/Text.tsx";

interface PeoplePickerProps {
  user: User;
  /** Yang sudah di dalam grup. */
  memberIds?: string[];
  /** Isian lain di atas daftarnya. */
  children?: ReactNode;
  submitTitle: string;
  busy: boolean;
  error: string | undefined;
  onSubmit: (userIds: string[]) => void;
}

/** Memilih orang untuk grup, dari kontak, dari chat yang ada, atau lewat nomor HP. */
export function PeoplePicker({
  user,
  memberIds,
  children,
  submitTitle,
  busy,
  error,
  onSubmit,
}: PeoplePickerProps) {
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const contacts = useFriends(user);
  const chats = useStored(useChat()?.store, listChats);
  const { people, selected, toggle, ...search } = usePeople(
    peopleFrom(chats ?? [], contacts.friends ?? [], user.id),
    { api, ownPhone: user.phone, ...(memberIds && { memberIds }) },
  );

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={headerHeight - insets.bottom}
      style={styles.fill}
    >
      <FlatList
        data={people}
        extraData={selected}
        keyExtractor={(person) => person.user.id}
        renderItem={({ item: { user, contactName } }) => (
          <Row
            id={user.id}
            title={contactName}
            photo={user.avatarKey}
            detail={formatPhone(user.phone)}
            selected={selected.has(user.id)}
            onPress={toggle}
          />
        )}
        ListHeaderComponent={
          <View style={styles.header}>
            {children}
            <Field
              question="Siapa yang mau diajak? Pilih di bawah, atau cari nomornya."
              error={search.error}
              keyboardType="phone-pad"
              autoComplete="off"
              placeholder="0812 3456 7890"
              value={search.phone}
              onChangeText={search.setPhone}
              onSubmitEditing={search.addPhone}
              submitBehavior="submit"
            />
            {search.phone.trim() !== "" && (
              <Button
                kind="quiet"
                title={search.busy ? "Mencari" : "Tambahkan nomor ini"}
                onPress={search.addPhone}
                disabled={search.busy}
              />
            )}
          </View>
        }
        ListFooterComponent={
          contacts.friends?.length ? undefined : (
            <View style={styles.header}>
              <ContactNotes {...contacts} />
            </View>
          )
        }
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      />
      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        {error && <Hint isError>{error}</Hint>}
        <Button
          title={selected.size > 0 ? `${submitTitle} (${selected.size} orang)` : submitTitle}
          onPress={() => onSubmit([...selected])}
          disabled={busy}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { paddingHorizontal: 16, paddingTop: 24 },
  list: { paddingBottom: 24 },
  footer: { paddingHorizontal: 16 },
});
