import {
  formatDay,
  formatTime,
  type LocalMessage,
  partnerOf,
  readRoom,
  TEXT_MAX,
  titleOf,
  unpackText,
} from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { formatPhone, type User } from "@chatara/shared";
import { dismissNotificationAsync } from "expo-notifications";
import { Stack, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChat } from "../../chat/ChatProvider.tsx";
import type { SqliteStore } from "../../chat/store.ts";
import { useStored } from "../../chat/useStored.ts";
import { useSession } from "../../session.tsx";
import { fontFamily, useTheme } from "../../theme.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { bubble } from "../../ui/Bubble.tsx";
import { Button } from "../../ui/Button.tsx";
import { Late } from "../../ui/Late.tsx";
import { Hint, Text } from "../../ui/Text.tsx";
import { useActive } from "../../useActive.ts";

const PAGE_SIZE = 50;

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  return user && <ChatRoom key={id} id={id} user={user} />;
}

function ChatRoom({ id, user }: { id: string; user: User }) {
  const chat = useChat();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const list = useRef<FlatList<LocalMessage>>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const older = useSubmit();
  const active = useActive();

  const read = useCallback((store: SqliteStore) => readRoom(store, id, limit), [id, limit]);
  const room = useStored(chat?.store, read);
  // Terbaru dulu, karena daftarnya dibalik supaya mulai dari bawah.
  const messages = useMemo(() => room?.messages.toReversed(), [room]);

  useEffect(() => {
    if (active) dismissNotificationAsync(id).catch(() => {});
  }, [active, id]);

  if (!chat || !room || !messages) return null;
  const { conversation, hasMoreHere } = room;
  if (!conversation) {
    return (
      <Late>
        <Hint style={styles.missing}>Chat ini belum ada di HP ini.</Hint>
      </Late>
    );
  }

  const { client } = chat;
  const title = titleOf(conversation, user.id);
  const partner = partnerOf(conversation, user.id);

  const loadOlder = () =>
    older.submit(async () => {
      // Yang sudah ada di HP tidak perlu jaringan.
      if (!hasMoreHere) await client.loadOlder(id);
      setLimit(room.limit + PAGE_SIZE);
    });
  const hasOlder = hasMoreHere || conversation.hasOlder;

  return (
    <KeyboardAvoidingView
      behavior="padding"
      // Jarak untuk bilah navigasi HP sudah termasuk di tinggi keyboard.
      keyboardVerticalOffset={headerHeight - insets.bottom}
      style={styles.fill}
    >
      <Stack.Screen
        options={{
          title,
          headerTitle: () => (
            <ChatTitle title={title} phone={partner?.name ? partner.phone : undefined} />
          ),
        }}
      />
      <FlatList
        ref={list}
        inverted
        data={messages}
        keyExtractor={(message) => message.id}
        renderItem={({ item, index }) => (
          <MessageItem
            message={item}
            previous={messages[index + 1]}
            own={item.senderId === user.id}
            onResend={client.resend}
          />
        )}
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled"
        onEndReached={hasOlder ? loadOlder : undefined}
        ListFooterComponent={
          hasOlder ? (
            <View style={styles.center}>
              <Button
                kind="link"
                title={older.error ? "Gagal memuat pesan lama. Coba lagi" : "Memuat pesan lama"}
                onPress={loadOlder}
              />
            </View>
          ) : undefined
        }
      />
      <View style={{ paddingBottom: insets.bottom }}>
        <Composer
          title={title}
          onSend={async (text) => {
            await client.send(id, text);
            list.current?.scrollToOffset({ offset: 0 });
          }}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

function ChatTitle({ title, phone }: { title: string; phone: string | undefined }) {
  return (
    <View style={styles.title}>
      <Avatar name={title} />
      <View style={styles.fill}>
        <Text style={styles.name} numberOfLines={1}>
          {title}
        </Text>
        {phone && <Hint numberOfLines={1}>{formatPhone(phone)}</Hint>}
      </View>
    </View>
  );
}

interface MessageItemProps {
  message: LocalMessage;
  /** Pesan tepat sebelumnya, untuk tahu kapan harinya berganti. */
  previous: LocalMessage | undefined;
  own: boolean;
  onResend: (id: string) => void;
}

const statusText: Record<LocalMessage["status"], string> = {
  sent: "Terkirim",
  pending: "Menunggu",
  failed: "Gagal terkirim",
};

function MessageItem({ message, previous, own, onResend }: MessageItemProps) {
  const theme = useTheme();
  const text = message.kind === "text" ? unpackText(message.payload) : undefined;
  const time = formatTime(message.createdAt);
  const day = formatDay(message.createdAt);
  const isNewDay = !previous || formatDay(previous.createdAt) !== day;

  return (
    <View>
      {isNewDay && <Hint style={styles.day}>{day}</Hint>}
      <View style={[styles.message, own ? styles.own : styles.other]}>
        <View
          style={[
            styles.bubble,
            own ? bubble.answer : bubble.ask,
            { backgroundColor: own ? theme.ask : theme.pending },
          ]}
        >
          <Text selectable style={own && styles.ownText}>
            {text ?? "Pesan ini belum didukung. Perbarui aplikasinya."}
          </Text>
        </View>
        <Hint
          style={styles.info}
          accessibilityLabel={own ? `${time}, ${statusText[message.status]}` : time}
        >
          {time}
          {own && (message.status === "sent" ? " ✓" : ` · ${statusText[message.status]}`)}
        </Hint>
        {message.status === "failed" && (
          <Button kind="link" title="Kirim ulang" onPress={() => onResend(message.id)} />
        )}
      </View>
    </View>
  );
}

function Composer({ title, onSend }: { title: string; onSend: (text: string) => void }) {
  const theme = useTheme();
  const [text, setText] = useState("");

  function send() {
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    onSend(trimmed);
  }

  return (
    <View style={styles.composer}>
      <TextInput
        accessibilityLabel={`Pesan untuk ${title}`}
        placeholder="Tulis pesan"
        placeholderTextColor={theme.textSoft}
        cursorColor={theme.text}
        multiline
        maxLength={TEXT_MAX}
        value={text}
        onChangeText={setText}
        style={[styles.input, { color: theme.text, borderColor: theme.line }]}
      />
      <Button title="Kirim" onPress={send} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  missing: { flex: 1, padding: 24, textAlign: "center", textAlignVertical: "center" },
  center: { alignItems: "center" },
  title: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12 },
  name: { fontWeight: "700" },
  messages: { paddingHorizontal: 16, paddingVertical: 8 },
  day: { alignSelf: "center", marginTop: 12, marginBottom: 4 },
  message: { maxWidth: "85%", marginVertical: 4 },
  own: { alignSelf: "flex-end", alignItems: "flex-end" },
  other: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubble: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 22 },
  ownText: { color: "#FFFFFF" },
  info: { paddingHorizontal: 4, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 160,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderWidth: 2,
    borderRadius: 24,
    fontFamily,
    fontSize: 16,
  },
});
