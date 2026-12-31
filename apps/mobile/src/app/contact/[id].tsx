import {
  blockWarning,
  formatSecurityCode,
  hasAccount,
  nameOf,
  partnerOf,
  phoneOf,
  reportLabels,
  securityCodeHint,
} from "@chatara/client-core";
import { useBlock, useReport, useSecurityCode } from "@chatara/client-core/react";
import { reportReasonSchema } from "@chatara/shared";
import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { api } from "../../api.ts";
import { useChat } from "../../chat/ChatProvider.tsx";
import { MissingChat } from "../../chat/MissingChat.tsx";
import type { SqliteStore } from "../../chat/store.ts";
import { useStored } from "../../chat/useStored.ts";
import { useSession } from "../../session.tsx";
import { Avatar } from "../../ui/Avatar.tsx";
import { Bubble } from "../../ui/Bubble.tsx";
import { Button } from "../../ui/Button.tsx";
import { Screen } from "../../ui/Screen.tsx";
import { SecretCode } from "../../ui/SecretCode.tsx";
import { Hint, Text, Title } from "../../ui/Text.tsx";

/** Info lawan bicara, tempat memblokir dan melaporkannya. `id` adalah ID chat 1-on-1-nya. */
export default function ContactScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const chat = useChat();
  const read = useCallback((store: SqliteStore) => store.getConversation(id), [id]);
  const conversation = useStored(chat?.store, read);
  const { busy, error, setBlocked } = useBlock(api, chat?.client);
  const partner = user && conversation && partnerOf(conversation, user.id);
  const isDeleted = partner ? !hasAccount(partner) : false;
  const code = useSecurityCode(chat?.client, id, isDeleted ? undefined : partner?.id);
  if (!partner) return <MissingChat />;

  const { isBlocked } = conversation;
  const name = nameOf(partner);
  const block = () =>
    Alert.alert(`Blokir ${name}?`, blockWarning, [
      { text: "Batal", style: "cancel" },
      { text: "Blokir", style: "destructive", onPress: () => setBlocked(partner.id, true) },
    ]);

  return (
    <Screen>
      <Avatar name={name} photo={partner.avatarKey} size={96} />
      <Title style={styles.name}>{name}</Title>
      <View style={styles.row}>
        <Bubble from="ask">{phoneOf(partner) ?? "Akun ini sudah dihapus."}</Bubble>
        {partner.about && <Bubble from="ask">{partner.about}</Bubble>}
      </View>
      {code && (
        <>
          <Text style={styles.heading} accessibilityRole="header">
            Kode keamanan
          </Text>
          <SecretCode>{formatSecurityCode(code)}</SecretCode>
          <Hint style={styles.hint}>{securityCodeHint(name)}</Hint>
        </>
      )}
      {!isDeleted && (
        <Button
          kind="quiet"
          title={isBlocked ? "Buka blokir" : "Blokir"}
          onPress={isBlocked ? () => setBlocked(partner.id, false) : block}
          disabled={busy}
        />
      )}
      {error && <Hint isError>{error}</Hint>}
      <Report userId={partner.id} name={name} />
    </Screen>
  );
}

function Report({ userId, name }: { userId: string; name: string }) {
  const { step, busy, error, open, close, send } = useReport(api, userId);

  if (step === "sent") {
    return (
      <Hint style={styles.sent} accessibilityLiveRegion="polite">
        Laporanmu sudah terkirim. Terima kasih.
      </Hint>
    );
  }
  if (step === "closed") return <Button kind="quiet" title="Laporkan" onPress={open} />;
  return (
    <>
      <Text style={styles.question} accessibilityRole="header">
        Kenapa kamu melaporkan {name}?
      </Text>
      {reportReasonSchema.options.map((reason) => (
        <Button
          key={reason}
          kind="quiet"
          title={reportLabels[reason]}
          onPress={() => send(reason)}
          disabled={busy}
        />
      ))}
      {error && <Hint isError>{error}</Hint>}
      <Button kind="link" title="Batal" onPress={close} disabled={busy} />
    </>
  );
}

const styles = StyleSheet.create({
  name: { marginTop: 12 },
  row: { gap: 10, marginTop: 24, marginBottom: 20 },
  heading: { fontWeight: "700" },
  hint: { marginBottom: 20 },
  question: { marginTop: 24, fontWeight: "700" },
  sent: { marginTop: 16 },
});
