import { currentMembers, nameOf, openDirect, roleOf, titleOf } from "@chatara/client-core";
import { formatPhone } from "@chatara/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../../api.ts";
import { useChat } from "../../../chat/ChatProvider.tsx";
import { MissingChat } from "../../../chat/MissingChat.tsx";
import { showChat } from "../../../chat/showChat.ts";
import { useGroup } from "../../../groups/useGroup.ts";
import { PhotoSetting } from "../../../PhotoSetting.tsx";
import { useSession } from "../../../session.tsx";
import { Avatar } from "../../../ui/Avatar.tsx";
import { Button } from "../../../ui/Button.tsx";
import { Row } from "../../../ui/Row.tsx";
import { Hint, Text, Title } from "../../../ui/Text.tsx";

/** Info grup, dan pengaturannya untuk admin. */
export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const chat = useChat();
  const { group, change, submit, busy, error } = useGroup(id);
  if (!user || !chat) return null;
  if (!group) return <MissingChat />;

  const members = currentMembers(group);
  const role = roleOf(group, user.id);
  const isAdmin = role === "admin";
  const title = titleOf(group, user.id);

  if (role === "left") {
    return (
      <View style={styles.header}>
        <Title>{title}</Title>
        <Text style={styles.left}>Kamu sudah bukan anggota grup ini.</Text>
      </View>
    );
  }

  function openMember(userId: string) {
    const member = members.find((member) => member.id === userId);
    if (!user || !chat || !member || userId === user.id) return;
    const { phone } = member;
    const openChat = () =>
      submit(async () =>
        showChat(router, await openDirect({ ...chat, api, ownId: user.id, phone, userId })),
      );
    if (!isAdmin) return openChat();

    const name = nameOf(member);
    const nextRole = member.role === "admin" ? "member" : "admin";
    const remove = () =>
      Alert.alert(`Keluarkan ${name} dari grup?`, undefined, [
        { text: "Batal", style: "cancel" },
        { text: "Keluarkan", onPress: () => change(() => api.removeMember(id, userId)) },
      ]);
    // Alert di Android hanya menampilkan tiga tombol. Menutupnya cukup dengan mengetuk di luar.
    Alert.alert(
      name,
      undefined,
      [
        { text: "Keluarkan", onPress: remove },
        {
          text: nextRole === "admin" ? "Jadikan admin" : "Cabut peran admin",
          onPress: () => change(() => api.setRole(id, userId, nextRole)),
        },
        { text: "Chat", onPress: openChat },
      ],
      { cancelable: true },
    );
  }

  const leave = () =>
    Alert.alert("Keluar dari grup ini?", "Pesan lamanya tetap bisa dibaca.", [
      { text: "Batal", style: "cancel" },
      { text: "Keluar", onPress: () => change(() => api.removeMember(id, user.id)) },
    ]);

  return (
    <FlatList
      data={members}
      keyExtractor={(member) => member.id}
      renderItem={({ item }) => (
        <Row
          id={item.id}
          title={item.id === user.id ? "Kamu" : nameOf(item)}
          photo={item.avatarKey}
          detail={formatPhone(item.phone)}
          note={item.role === "admin" ? "Admin" : undefined}
          disabled={busy || item.id === user.id}
          onPress={openMember}
        />
      )}
      ListHeaderComponent={
        <View style={styles.header}>
          {isAdmin ? (
            <PhotoSetting
              name={title}
              photo={group.avatarKey}
              onChange={async (avatarKey) =>
                chat.client.addConversation(await api.updateGroup(id, { avatarKey }))
              }
            />
          ) : (
            <View style={styles.photo}>
              <Avatar name={title} photo={group.avatarKey} size={96} />
            </View>
          )}
          <Title>{title}</Title>
          {error && <Hint isError>{error}</Hint>}
          {isAdmin && (
            <View style={styles.actions}>
              <Button
                title="Tambah anggota"
                onPress={() => router.push(`/group/${id}/people`)}
                disabled={busy}
              />
              <Button
                kind="quiet"
                title="Ubah judul"
                onPress={() => router.push(`/group/${id}/title`)}
                disabled={busy}
              />
            </View>
          )}
          <Text style={styles.count} accessibilityRole="header">
            {members.length} anggota
          </Text>
        </View>
      }
      ListFooterComponent={
        <View style={styles.header}>
          <Button kind="quiet" title="Keluar dari grup" onPress={leave} disabled={busy} />
        </View>
      }
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    />
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 16 },
  photo: { marginBottom: 12 },
  left: { marginTop: 12 },
  actions: { marginTop: 8 },
  count: { marginTop: 24, fontWeight: "700" },
});
