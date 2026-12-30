import { type Chat, formatShort, previewOf, titleOf } from "@chatara/client-core";
import { Stack, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChat } from "../chat/ChatProvider.tsx";
import type { SqliteStore } from "../chat/store.ts";
import { useStored } from "../chat/useStored.ts";
import { useSession } from "../session.tsx";
import { kunyit, malam, useTheme } from "../theme.ts";
import { Avatar } from "../ui/Avatar.tsx";
import { Button } from "../ui/Button.tsx";
import { Hint, Text } from "../ui/Text.tsx";

const listChats = (store: SqliteStore) => store.listChats();

export default function ChatListScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const chat = useChat();
  const chats = useStored(chat?.store, listChats);
  const openChat = useCallback((id: string) => router.push(`/chat/${id}`), [router]);

  return (
    <View style={styles.fill}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Button kind="link" title="Akun" onPress={() => router.push("/account")} />
          ),
        }}
      />
      {chat && !chat.online && <OfflineNotice />}
      <FlatList
        data={chats}
        keyExtractor={(item) => item.conversation.id}
        renderItem={({ item }) => <ChatRow chat={item} onOpen={openChat} />}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          chats && <Hint style={styles.empty}>Belum ada chat. Mulai dengan nomor HP temanmu.</Hint>
        }
      />
      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        <Button title="Chat baru" onPress={() => router.push("/new")} />
      </View>
    </View>
  );
}

function ChatRow({ chat, onOpen }: { chat: Chat; onOpen: (id: string) => void }) {
  const theme = useTheme();
  const { user } = useSession();
  const ownId = user?.id ?? "";
  const { conversation, last } = chat;
  const title = titleOf(conversation, ownId);

  return (
    <Pressable
      accessibilityRole="button"
      android_ripple={{ color: theme.pending }}
      onPress={() => onOpen(conversation.id)}
      style={styles.row}
    >
      <Avatar name={title} />
      <View style={styles.summary}>
        <Text style={styles.name} numberOfLines={1}>
          {title}
        </Text>
        <Hint numberOfLines={1}>{previewOf(last, ownId)}</Hint>
      </View>
      {last && <Hint style={styles.time}>{formatShort(last.createdAt)}</Hint>}
    </Pressable>
  );
}

/** Ditunda sebentar, supaya tidak berkedip saat aplikasi baru dibuka dan sedang menyambung. */
function OfflineNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;
  return (
    <Hint style={styles.offline} accessibilityLiveRegion="polite">
      Menunggu jaringan. Pesanmu terkirim otomatis setelah tersambung.
    </Hint>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1, paddingVertical: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  summary: { flex: 1 },
  name: { fontWeight: "600" },
  time: { alignSelf: "flex-start", marginTop: 2 },
  empty: { flex: 1, padding: 24, textAlign: "center", textAlignVertical: "center" },
  footer: { paddingHorizontal: 16 },
  offline: {
    marginHorizontal: 16,
    marginVertical: 4,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: kunyit,
    color: malam,
  },
});
