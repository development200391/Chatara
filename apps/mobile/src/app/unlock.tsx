import { useSubmit } from "@chatara/client-core/react";
import { useState } from "react";
import { StyleSheet } from "react-native";
import { api } from "../api.ts";
import { type Chat, useChat } from "../chat/ChatProvider.tsx";
import { useSession } from "../session.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Logo, Screen } from "../ui/Screen.tsx";
import { Hint, Text, Title } from "../ui/Text.tsx";

type Keyring = Chat["client"]["keyring"];

/** Untuk HP baru yang belum mendapat kunci akunnya. */
export default function UnlockScreen() {
  const chat = useChat();
  const [isResetting, setIsResetting] = useState(false);
  if (!chat) return null;
  const { keyring } = chat.client;

  return (
    <Screen>
      <Logo />
      {chat.keyState !== "locked" ? (
        <Text>{chat.online ? "Menyiapkan chatmu" : "Menghubungkan ke server"}</Text>
      ) : isResetting ? (
        <Reset keyring={keyring} onBack={() => setIsResetting(false)} />
      ) : (
        <Unlock keyring={keyring} onReset={() => setIsResetting(true)} />
      )}
    </Screen>
  );
}

function Unlock({ keyring, onReset }: { keyring: Keyring; onReset: () => void }) {
  const { signOut } = useSession();
  const [code, setCode] = useState("");
  const { busy, error, setError, submit } = useSubmit();

  function open() {
    if (code.trim()) submit(() => keyring.restore(code));
    else setError("Kodenya belum diisi.");
  }

  const logout = () =>
    submit(async () => {
      await api.logout();
      signOut();
    });

  return (
    <>
      <Title>Buka riwayat chatmu</Title>
      <Text style={styles.gap}>Chatmu terkunci, dan HP ini belum punya kuncinya.</Text>
      <Field
        question="Apa kode pemulihanmu?"
        hint="32 huruf dan angka. Lihat di perangkat yang sudah masuk: Akun, lalu Kode pemulihan."
        error={error}
        autoFocus
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect={false}
        value={code}
        onChangeText={setCode}
        onSubmitEditing={open}
        submitBehavior="submit"
      />
      <Button title={busy ? "Membuka" : "Buka chat"} onPress={open} disabled={busy} />
      <Button kind="quiet" title="Saya tidak punya kodenya" onPress={onReset} disabled={busy} />
      <Button kind="quiet" title="Keluar" onPress={logout} disabled={busy} />
    </>
  );
}

function Reset({ keyring, onBack }: { keyring: Keyring; onBack: () => void }) {
  const { busy, error, submit } = useSubmit();
  return (
    <>
      <Title>Mulai dari awal?</Title>
      <Text style={styles.gap}>
        Chat lama tidak akan bisa dibuka lagi, dan perangkat lain dikeluarkan dari akunmu. Teman
        chatmu akan melihat bahwa kode keamananmu berubah.
      </Text>
      {error && <Hint isError>{error}</Hint>}
      <Button
        title={busy ? "Memproses" : "Mulai dari awal"}
        onPress={() => submit(keyring.reset)}
        disabled={busy}
      />
      <Button kind="quiet" title="Kembali" onPress={onBack} disabled={busy} />
    </>
  );
}

const styles = StyleSheet.create({
  gap: { marginTop: 12, marginBottom: 20 },
});
