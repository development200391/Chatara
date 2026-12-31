import { formatRecoveryCode } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { setStringAsync } from "expo-clipboard";
import { useEffect, useState } from "react";
import { useChat } from "../chat/ChatProvider.tsx";
import { Button } from "../ui/Button.tsx";
import { Screen } from "../ui/Screen.tsx";
import { SecretCode } from "../ui/SecretCode.tsx";
import { Hint, Text } from "../ui/Text.tsx";

export default function RecoveryScreen() {
  const keyring = useChat()?.client.keyring;
  const [code, setCode] = useState<string>();
  const [isCopied, setIsCopied] = useState(false);
  const { error, submit } = useSubmit();

  // biome-ignore lint/correctness/useExhaustiveDependencies: cukup dibaca sekali saat dibuka
  useEffect(() => {
    if (keyring) submit(async () => setCode(await keyring.recoveryCode()));
  }, [keyring]);

  return (
    <Screen>
      <Text>
        Dengan kode ini, chat lamamu bisa dibuka di perangkat baru walau semua perangkatmu hilang.
        Simpan di tempat aman, contohnya di aplikasi kata sandi atau di kertas.
      </Text>
      {code && <SecretCode>{formatRecoveryCode(code)}</SecretCode>}
      <Hint isError={error !== undefined}>
        {error ?? "Jangan berikan ke siapa pun. Chatara tidak pernah menanyakannya lewat chat."}
      </Hint>
      {code && (
        <Button
          title={isCopied ? "Tersalin" : "Salin kode"}
          onPress={() =>
            submit(async () => {
              await setStringAsync(code);
              setIsCopied(true);
            })
          }
        />
      )}
    </Screen>
  );
}
