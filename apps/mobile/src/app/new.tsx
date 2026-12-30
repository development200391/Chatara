import { useSubmit } from "@chatara/client-core/react";
import { normalizePhone } from "@chatara/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { api } from "../api.ts";
import { useChat } from "../chat/ChatProvider.tsx";
import { useSession } from "../session.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Screen } from "../ui/Screen.tsx";

export default function NewChatScreen() {
  const router = useRouter();
  const chat = useChat();
  const { user } = useSession();
  const [value, setValue] = useState("");
  const { busy, error, setError, submit } = useSubmit();

  function handleSubmit() {
    const phone = normalizePhone(value);
    if (!phone) {
      setError("Nomornya belum benar. Contoh: 0812 3456 7890.");
      return;
    }
    if (phone === user?.phone) {
      setError("Itu nomormu sendiri.");
      return;
    }
    submit(async () => {
      const conversation = await api.openChat(phone);
      await chat?.client.addConversation(conversation);
      router.replace(`/chat/${conversation.id}`);
    });
  }

  return (
    <Screen>
      <Field
        question="Mau chat dengan nomor berapa?"
        error={error}
        autoFocus
        keyboardType="phone-pad"
        autoComplete="off"
        placeholder="0812 3456 7890"
        value={value}
        onChangeText={setValue}
        onSubmitEditing={handleSubmit}
        submitBehavior="submit"
      />
      <Button title={busy ? "Mencari" : "Mulai chat"} onPress={handleSubmit} disabled={busy} />
    </Screen>
  );
}
