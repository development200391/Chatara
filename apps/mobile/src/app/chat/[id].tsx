import {
  type Attachment,
  acceptChangedPeople,
  actionLabels,
  actionsFor,
  type ChatClient,
  closedNoteOf,
  currentMembers,
  describeChangedKeys,
  describeDetails,
  describeEvent,
  describeMissing,
  describeUnannounced,
  formatDay,
  formatTime,
  isDeleted,
  type LocalMessage,
  type MessageAction,
  type Progress,
  partnerOf,
  phoneOf,
  photoOf,
  progressLabels,
  progressOf,
  type Quote,
  quoteOf,
  readRoom,
  roleOf,
  senderNameOf,
  type Transfers,
  titleOf,
  unpackFile,
  unpackText,
} from "@chatara/client-core";
import { useActivity, useBlock, useProgress, useSubmit } from "@chatara/client-core/react";
import type { User } from "@chatara/shared";
import { setStringAsync } from "expo-clipboard";
import { dismissNotificationAsync } from "expo-notifications";
import { Stack, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../api.ts";
import { CallButtons } from "../../calls/CallButtons.tsx";
import { CallMessage } from "../../calls/CallMessage.tsx";
import { useChat } from "../../chat/ChatProvider.tsx";
import { Composer } from "../../chat/Composer.tsx";
import { DocumentMessage } from "../../chat/DocumentMessage.tsx";
import { EditBox } from "../../chat/EditBox.tsx";
import { MissingChat } from "../../chat/MissingChat.tsx";
import { PictureMessage } from "../../chat/PictureMessage.tsx";
import { QuoteText } from "../../chat/QuoteText.tsx";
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
import { useContentTop } from "../../ui/useContentTop.ts";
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
  const contentTop = useContentTop();
  const { pending } = useTheme();
  const insets = useSafeAreaInsets();
  const list = useRef<FlatList<LocalMessage>>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  /** Pesan yang tombol-tombolnya sedang terbuka. */
  const [openId, setOpenId] = useState<string>();
  /** Pesan yang sedang dibalas atau diedit. */
  const [draft, setDraft] = useState<{ action: "reply" | "edit"; id: string }>();
  const [jumpId, setJumpId] = useState<string>();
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

  useEffect(() => {
    // Pesannya bisa baru tampil setelah `limit` dinaikkan.
    const index = messages?.findIndex((message) => message.id === jumpId) ?? -1;
    if (index < 0) return;
    list.current?.scrollToIndex({ index, viewPosition: 0.5 });
    setJumpId(undefined);
  }, [messages, jumpId]);

  const newest = messages?.[0];
  const sentId = newest?.senderId === user.id && newest.kind !== "call" ? newest.id : undefined;
  useEffect(() => {
    // Yang baru dikirim langsung terlihat, walau daftarnya sedang digulir ke atas.
    if (sentId) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [sentId]);

  const activity = useActivity({
    activity: client?.activity,
    conversation: room?.conversation,
    ownId: user.id,
    isShown: focused,
  });

  if (!chat || !client || !room || !messages) return null;
  const { conversation, hasMoreHere, targets, changedIds, unannouncedIds } = room;
  if (!conversation) return <MissingChat />;

  const { files, store } = chat;
  const isGroup = conversation.type === "group";
  const hasLeft = roleOf(conversation, user.id) === "left";
  const closedNote = closedNoteOf(conversation, user.id);
  const isClosed = closedNote !== undefined || conversation.isBlocked;
  const title = titleOf(conversation, user.id);
  const partner = partnerOf(conversation, user.id);
  const memberCount = hasLeft
    ? "Bukan anggota lagi"
    : `${currentMembers(conversation).length} anggota`;

  const phone = partner?.name && phoneOf(partner);

  // Bisa saja dihapus selama ditulis.
  const target = draft && messages.find((one) => one.id === draft.id && !isDeleted(one));
  const isEditing = target !== undefined && draft?.action === "edit";
  const reply = target && !isEditing ? target : undefined;
  const closeDraft = () => setDraft(undefined);

  function act(action: MessageAction, message: LocalMessage) {
    setOpenId(undefined);
    if (action !== "delete") return setDraft({ action, id: message.id });
    Alert.alert("Hapus pesan ini untuk semua orang?", undefined, [
      { text: "Batal", style: "cancel" },
      { text: "Hapus", style: "destructive", onPress: () => client?.remove(message) },
    ]);
  }

  /** Yang dibalas bisa lebih lama dari yang sedang ditampilkan. */
  function showTarget({ id: targetId, seq = 0 }: LocalMessage) {
    setLimit(Math.max(limit, syncedSeq - seq + 1));
    setJumpId(targetId);
  }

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
      keyboardVerticalOffset={contentTop - insets.bottom}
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
              hint={isGroup ? "Membuka info grup" : "Membuka info kontak"}
              onPress={() => router.push(isGroup ? `/group/${id}` : `/contact/${id}`)}
            />
          ),
          headerRight: () =>
            partner && !isClosed && <CallButtons calls={client.calls} conversationId={id} />,
        }}
      />
      <FlatList
        ref={list}
        inverted
        data={messages}
        keyExtractor={(message) => message.id}
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          // Tinggi pesannya belum diketahui, jadi didekati dulu supaya ikut digambar.
          list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
          setTimeout(() => list.current?.scrollToIndex({ index, viewPosition: 0.5 }), 100);
        }}
        renderItem={({ item, index }) => {
          const previous = messages[index + 1];
          const day = formatDay(item.createdAt);
          const isNewDay = !previous || formatDay(previous.createdAt) !== day;
          const own = item.senderId === user.id;
          // Pesan beruntun dari orang yang sama cukup diberi nama sekali.
          const isNewSender =
            isNewDay || previous.senderId !== item.senderId || previous.kind === "system";
          return (
            <View>
              {isNewDay && <Hint style={styles.day}>{day}</Hint>}
              {item.kind === "system" ? (
                <Hint style={styles.event}>{describeEvent(item, conversation, user.id)}</Hint>
              ) : item.kind === "call" ? (
                <CallMessage
                  message={item}
                  calls={client.calls}
                  ownId={user.id}
                  canCall={!isClosed}
                />
              ) : (
                <MessageItem
                  message={item}
                  client={client}
                  quote={
                    item.targetId
                      ? quoteOf(targets.get(item.targetId), conversation, user.id)
                      : undefined
                  }
                  onQuotePress={() => {
                    const quoted = targets.get(item.targetId ?? "");
                    if (quoted) showTarget(quoted);
                  }}
                  actions={isClosed ? [] : actionsFor(item, user.id)}
                  isOpen={item.id === openId}
                  onToggle={() => setOpenId(item.id === openId ? undefined : item.id)}
                  onAction={(action) => act(action, item)}
                  progress={own ? progressOf(item, conversation, user.id) : undefined}
                  sender={
                    isGroup && !own && isNewSender
                      ? senderNameOf(conversation, item.senderId)
                      : undefined
                  }
                />
              )}
            </View>
          );
        }}
        // Pesan baru tidak menggeser yang sedang dibaca, kecuali daftarnya memang di paling bawah.
        maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 100 }}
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
      {changedIds.length > 0 && (
        <View style={[styles.notice, { backgroundColor: pending }]}>
          <Text accessibilityLiveRegion="polite">
            {describeChangedKeys(conversation, changedIds)}
          </Text>
          <View style={styles.noticeButtons}>
            {partner && (
              <Button
                kind="link"
                title="Lihat kode"
                onPress={() => router.push(`/contact/${id}`)}
              />
            )}
            <Button
              kind="link"
              title="Mengerti"
              onPress={() => acceptChangedPeople(store.keys, changedIds)}
            />
          </View>
        </View>
      )}
      {unannouncedIds.length > 0 && (
        <View style={[styles.notice, { backgroundColor: pending }]}>
          <Text accessibilityLiveRegion="polite">
            {describeUnannounced(conversation, unannouncedIds, user.id)}
          </Text>
          <View style={styles.noticeButtons}>
            <Button kind="link" title="Lihat anggota" onPress={() => router.push(`/group/${id}`)} />
            <Button
              kind="link"
              title="Mengerti"
              onPress={() => client.acceptMembers(id, unannouncedIds)}
            />
          </View>
        </View>
      )}
      <View style={{ paddingBottom: insets.bottom }}>
        {closedNote ? (
          <Hint style={styles.closed}>{closedNote}</Hint>
        ) : partner && conversation.isBlocked ? (
          <BlockedBar name={title} userId={partner.id} client={client} />
        ) : (
          <>
            <Composer
              title={title}
              isHidden={isEditing}
              reply={reply && { id: reply.id, ...quoteOf(reply, conversation, user.id) }}
              onCancelReply={closeDraft}
              onTyping={() => client.activity.reportTyping(id)}
              onSend={async (text, prepared) => {
                // Kalau yang dikirim beberapa sekaligus, hanya yang pertama yang membalas.
                let targetId = reply?.id;
                closeDraft();
                for (const { attachment, uri } of prepared) {
                  await files.adopt(attachment.id, uri);
                  await client.sendFile(id, attachment, targetId);
                  targetId = undefined;
                }
                if (text) await client.send(id, text, targetId);
              }}
            />
            {isEditing && (
              <EditBox
                key={target.id}
                original={unpackText(target.payload) ?? ""}
                onSave={(text) => client.edit(target, text)}
                onClose={closeDraft}
              />
            )}
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

/** Menggantikan kotak tulis selama lawan bicaranya diblokir. */
function BlockedBar(props: { name: string; userId: string; client: ChatClient }) {
  const { name, userId, client } = props;
  const { busy, error, setBlocked } = useBlock(api, client);
  return (
    <View style={styles.blocked}>
      <Hint isError={error !== undefined}>{error ?? `Kamu memblokir ${name}.`}</Hint>
      <Button
        kind="link"
        title="Buka blokir"
        onPress={() => setBlocked(userId, false)}
        disabled={busy}
      />
    </View>
  );
}

interface ChatTitleProps {
  title: string;
  photo: string | null;
  detail: string | null | undefined;
  hint: string;
  onPress: () => void;
}

function ChatTitle({ title, photo, detail, hint, onPress }: ChatTitleProps) {
  return (
    <Pressable
      style={styles.title}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityHint={hint}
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
  /** Hanya untuk pesan sendiri. */
  progress: Progress | undefined;
  /** Nama pengirim, hanya di grup. */
  sender: string | undefined;
  /** Pesan yang dibalas. */
  quote: Quote | undefined;
  onQuotePress: () => void;
  actions: MessageAction[];
  isOpen: boolean;
  onToggle: () => void;
  onAction: (action: MessageAction) => void;
}

function MessageItem({
  message,
  client,
  progress,
  sender,
  quote,
  onQuotePress,
  actions,
  isOpen,
  onToggle,
  onAction,
}: MessageItemProps) {
  const theme = useTheme();
  const own = progress !== undefined;
  const text = message.kind === "text" ? unpackText(message.payload) : undefined;
  const file = unpackFile(message);
  const missing = describeMissing(message);
  const time = [formatTime(message.createdAt), ...describeDetails(message)];
  const isWaiting = progress === "pending" || progress === "failed";
  const infoLabel = [...time, progress && (isWaiting || !missing) && progressLabels[progress]]
    .filter(Boolean)
    .join(", ");

  return (
    <View style={[styles.message, own ? styles.own : styles.other]}>
      {sender && (
        <Hint style={styles.sender} numberOfLines={1}>
          {sender}
        </Hint>
      )}
      {quote && !missing && (
        <Pressable
          onPress={onQuotePress}
          disabled={!quote.sender}
          accessibilityRole="button"
          accessibilityHint="Menampilkan pesan yang dibalas"
          style={styles.quote}
        >
          <QuoteText {...quote} />
        </Pressable>
      )}
      {file ? (
        <FileContent file={file} own={own} onLongPress={onToggle} />
      ) : missing ? (
        <View style={[styles.bubble, styles.missing, { borderColor: theme.line }]}>
          <Hint style={styles.missingText}>{missing}</Hint>
        </View>
      ) : (
        <Pressable
          onLongPress={onToggle}
          accessibilityHint={actions.length > 0 ? "Tekan lama untuk pilihan" : undefined}
          style={[
            styles.bubble,
            own ? bubble.answer : bubble.ask,
            { backgroundColor: own ? theme.ask : theme.pending },
          ]}
        >
          <Text style={own && styles.ownText}>
            {text ?? "Pesan ini belum didukung. Perbarui aplikasinya."}
          </Text>
        </Pressable>
      )}
      <View style={styles.info} accessible accessibilityLabel={infoLabel}>
        <Hint style={styles.time}>
          {time.join(" · ")}
          {message.status === "uploading" && file ? (
            <UploadProgress transfers={client.transfers} fileId={file.id} />
          ) : (
            isWaiting && ` · ${progressLabels[progress]}`
          )}
        </Hint>
        {progress && !missing && <Ticks progress={progress} />}
      </View>
      {isOpen && (
        <View style={styles.actions}>
          {text !== undefined && (
            <Button
              kind="link"
              title="Salin"
              onPress={() => {
                onToggle();
                setStringAsync(text);
              }}
            />
          )}
          {actions.map((action) => (
            <Button
              key={action}
              kind="link"
              title={actionLabels[action]}
              onPress={() => onAction(action)}
            />
          ))}
        </View>
      )}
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
  );
}

interface FileContentProps {
  file: Attachment;
  own: boolean;
  onLongPress: () => void;
}

function FileContent({ file, ...props }: FileContentProps) {
  switch (file.kind) {
    case "image":
    case "video":
      return <PictureMessage picture={file} {...props} />;
    case "voice":
      return <VoiceMessage voice={file} {...props} />;
    case "file":
      return <DocumentMessage document={file} {...props} />;
  }
}

function UploadProgress({ transfers, fileId }: { transfers: Transfers; fileId: string }) {
  const progress = useProgress(transfers, fileId);
  return progress === undefined ? " · Menunggu" : ` · Mengunggah ${progress}%`;
}

const styles = StyleSheet.create({
  notice: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 14,
    paddingBottom: 4,
    borderRadius: 14,
  },
  noticeButtons: { flexDirection: "row", gap: 20 },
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
  quote: { maxWidth: "100%", marginBottom: 4 },
  missing: { borderWidth: 1 },
  missingText: { fontStyle: "italic" },
  info: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 4 },
  time: { fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", flexWrap: "wrap", columnGap: 16 },
  closed: { padding: 16, textAlign: "center" },
  blocked: {
    padding: 8,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
  },
});
