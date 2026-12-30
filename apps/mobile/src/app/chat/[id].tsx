import {
  type Attachment,
  type ChatClient,
  currentMembers,
  describeEvent,
  formatDay,
  formatTime,
  type LocalMessage,
  type Progress,
  partnerOf,
  photoOf,
  progressLabels,
  progressOf,
  readRoom,
  roleOf,
  senderNameOf,
  type Transfers,
  titleOf,
  unpackFile,
  unpackText,
} from "@chatara/client-core";
import { useActivity, useProgress, useSubmit } from "@chatara/client-core/react";
import { formatPhone, type User } from "@chatara/shared";
import { dismissNotificationAsync } from "expo-notifications";
import { Stack, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChat } from "../../chat/ChatProvider.tsx";
import { Composer } from "../../chat/Composer.tsx";
import { DocumentMessage } from "../../chat/DocumentMessage.tsx";
import { MissingChat } from "../../chat/MissingChat.tsx";
import { PictureMessage } from "../../chat/PictureMessage.tsx";
import type { SqliteStore } from "../../chat/store.ts";
import { Ticks } from "../../chat/Ticks.tsx";
import { useStored } from "../../chat/useStored.ts";
import { VoiceMessage } from "../../chat/VoiceMessage.tsx";
import { stopVoice } from "../../chat/voicePlayer.ts";
import { useSession } from "../../session.tsx";
import { useTheme } from "../../theme.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { bubble } from "../../ui/Bubble.tsx";
import { Button } from "../../ui/Button.tsx";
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
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const list = useRef<FlatList<LocalMessage>>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const older = useSubmit();
  const active = useActive();
  const focused = useIsFocused();

  const read = useCallback((store: SqliteStore) => readRoom(store, id, limit), [id, limit]);
  const room = useStored(chat?.store, read);
  // Terbaru dulu, karena daftarnya dibalik supaya mulai dari bawah.
  const messages = useMemo(() => room?.messages.toReversed(), [room]);

  useEffect(() => {
    if (active) dismissNotificationAsync(id).catch(() => {});
  }, [active, id]);

  const client = chat?.client;
  const syncedSeq = room?.conversation?.syncedSeq ?? 0;
  useEffect(() => {
    // `syncedSeq` naik setiap ada pesan baru.
    if (active && focused && syncedSeq > 0) client?.markRead(id).catch(() => {});
  }, [client, id, active, focused, syncedSeq]);

  useEffect(() => stopVoice, []);

  const activity = useActivity({
    activity: client?.activity,
    conversation: room?.conversation,
    ownId: user.id,
    isShown: focused,
  });

  if (!chat || !client || !room || !messages) return null;
  const { conversation, hasMoreHere } = room;
  if (!conversation) return <MissingChat />;

  const { files } = chat;
  const isGroup = conversation.type === "group";
  const hasLeft = roleOf(conversation, user.id) === "left";
  const title = titleOf(conversation, user.id);
  const partner = partnerOf(conversation, user.id);
  const memberCount = hasLeft
    ? "Bukan anggota lagi"
    : `${currentMembers(conversation).length} anggota`;

  const phone = partner?.name && formatPhone(partner.phone);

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
            <ChatTitle
              title={title}
              photo={photoOf(conversation, user.id)}
              detail={activity ?? (isGroup ? memberCount : phone)}
              onPress={isGroup ? () => router.push(`/group/${id}`) : undefined}
            />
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
            client={client}
            previous={messages[index + 1]}
            progress={
              item.senderId === user.id ? progressOf(item, conversation, user.id) : undefined
            }
            sender={isGroup ? senderNameOf(conversation, item.senderId) : undefined}
            event={item.kind === "system" ? describeEvent(item, conversation, user.id) : undefined}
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
        {hasLeft ? (
          <Hint style={styles.closed}>Kamu sudah bukan anggota grup ini.</Hint>
        ) : (
          <Composer
            title={title}
            onTyping={() => client.activity.reportTyping(id)}
            onSend={async (text, prepared) => {
              for (const { attachment, uri } of prepared) {
                await files.adopt(attachment.id, uri);
                await client.sendFile(id, attachment);
              }
              if (text) await client.send(id, text);
              list.current?.scrollToOffset({ offset: 0 });
            }}
          />
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

interface ChatTitleProps {
  title: string;
  photo: string | null;
  detail: string | null | undefined;
  /** Hanya di grup, untuk membuka infonya. */
  onPress: (() => void) | undefined;
}

function ChatTitle({ title, photo, detail, onPress }: ChatTitleProps) {
  return (
    <Pressable
      style={styles.title}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress && "button"}
      accessibilityHint={onPress && "Membuka info grup"}
    >
      <Avatar name={title} photo={photo} />
      <View style={styles.fill}>
        <Text style={styles.name} numberOfLines={1}>
          {title}
        </Text>
        {detail && <Hint numberOfLines={1}>{detail}</Hint>}
      </View>
    </Pressable>
  );
}

interface MessageItemProps {
  message: LocalMessage;
  client: ChatClient;
  /** Pesan tepat sebelumnya, untuk tahu kapan harinya berganti. */
  previous: LocalMessage | undefined;
  /** Hanya untuk pesan sendiri. */
  progress: Progress | undefined;
  /** Nama pengirim, hanya di grup. */
  sender: string | undefined;
  /** Kalimat untuk perubahan grup, sebagai ganti isi pesan. */
  event: string | undefined;
}

function MessageItem({ message, client, previous, progress, sender, event }: MessageItemProps) {
  const theme = useTheme();
  const own = progress !== undefined;
  const text = message.kind === "text" ? unpackText(message.payload) : undefined;
  const file = unpackFile(message);
  const time = formatTime(message.createdAt);
  const day = formatDay(message.createdAt);
  const isNewDay = !previous || formatDay(previous.createdAt) !== day;
  // Pesan beruntun dari orang yang sama cukup diberi nama sekali.
  const isNewSender =
    isNewDay || previous.senderId !== message.senderId || previous.kind === "system";

  if (event) {
    return (
      <View>
        {isNewDay && <Hint style={styles.day}>{day}</Hint>}
        <Hint style={styles.event}>{event}</Hint>
      </View>
    );
  }

  return (
    <View>
      {isNewDay && <Hint style={styles.day}>{day}</Hint>}
      <View style={[styles.message, own ? styles.own : styles.other]}>
        {sender && !own && isNewSender && (
          <Hint style={styles.sender} numberOfLines={1}>
            {sender}
          </Hint>
        )}
        {file ? (
          <FileContent file={file} own={own} />
        ) : (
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
        )}
        <View
          style={styles.info}
          accessible
          accessibilityLabel={progress ? `${time}, ${progressLabels[progress]}` : time}
        >
          <Hint style={styles.time}>
            {time}
            {message.status === "uploading" && file ? (
              <UploadProgress transfers={client.transfers} fileId={file.id} />
            ) : (
              progress && message.status !== "sent" && ` · ${progressLabels[progress]}`
            )}
          </Hint>
          {progress && <Ticks progress={progress} />}
        </View>
        {message.status === "uploading" && (
          <Button kind="link" title="Batal" onPress={() => client.discard(message)} />
        )}
        {message.status === "failed" && (
          <View style={styles.actions}>
            <Button kind="link" title="Hapus" onPress={() => client.discard(message)} />
            <Button kind="link" title="Kirim ulang" onPress={() => client.resend(message)} />
          </View>
        )}
      </View>
    </View>
  );
}

function FileContent({ file, own }: { file: Attachment; own: boolean }) {
  switch (file.kind) {
    case "image":
    case "video":
      return <PictureMessage picture={file} own={own} />;
    case "voice":
      return <VoiceMessage voice={file} own={own} />;
    case "file":
      return <DocumentMessage document={file} own={own} />;
  }
}

function UploadProgress({ transfers, fileId }: { transfers: Transfers; fileId: string }) {
  const progress = useProgress(transfers, fileId);
  return progress === undefined ? " · Menunggu" : ` · Mengunggah ${progress}%`;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: "center" },
  title: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12 },
  name: { fontWeight: "700" },
  messages: { paddingHorizontal: 16, paddingVertical: 8 },
  day: { alignSelf: "center", marginTop: 12, marginBottom: 4 },
  event: { alignSelf: "center", maxWidth: "85%", marginVertical: 6, textAlign: "center" },
  message: { maxWidth: "85%", marginVertical: 4 },
  sender: { paddingHorizontal: 4, paddingBottom: 2, fontWeight: "600" },
  own: { alignSelf: "flex-end", alignItems: "flex-end" },
  other: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubble: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 22 },
  ownText: { color: "#FFFFFF" },
  info: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 4 },
  time: { fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 16 },
  closed: { padding: 16, textAlign: "center" },
});
