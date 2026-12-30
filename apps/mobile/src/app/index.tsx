import { type Chat, formatShort, previewOf, titleOf } from "@chatara/client-core";
import { Stack, useRouter } from "expo-router";
import { useCallback } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChat } from "../chat/ChatProvider.tsx";
import type { SqliteStore } from "../chat/store.ts";
import { useStored } from "../chat/useStored.ts";
import { PushBanner } from "../push/PushBanner.tsx";
import { useSession } from "../session.tsx";
import { kunyit, malam } from "../theme.ts";
import { Button } from "../ui/Button.tsx";
import { Late } from "../ui/Late.tsx";
import { Row } from "../ui/Row.tsx";
import { Hint } from "../ui/Text.tsx";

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
      {chat && !chat.online && (
        <Late>
          <Hint style={styles.offline} accessibilityLiveRegion="polite">
            Menunggu jaringan. Pesanmu terkirim otomatis setelah tersambung.
          </Hint>
        </Late>
      )}
      {chats && chats.length > 0 && <PushBanner />}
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
  const { user } = useSession();
  const ownId = user?.id ?? "";
  const { conversation, last } = chat;

  return (
    <Row
      id={conversation.id}
      title={titleOf(conversation, ownId)}
      detail={previewOf(chat, ownId)}
      time={last && formatShort(last.createdAt)}
      onPress={onOpen}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1, paddingVertical: 4 },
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
