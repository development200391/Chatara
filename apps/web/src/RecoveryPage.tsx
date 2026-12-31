import { formatRecoveryCode, type Keyring } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { useEffect, useState } from "react";
import { focusOnMount } from "./Field.tsx";

interface RecoveryPageProps {
  keyring: Keyring;
  onBack: () => void;
}

export function RecoveryPage({ keyring, onBack }: RecoveryPageProps) {
  const [code, setCode] = useState<string>();
  const [isCopied, setIsCopied] = useState(false);
  const { error, submit } = useSubmit();

  // biome-ignore lint/correctness/useExhaustiveDependencies: cukup dibaca sekali saat dibuka
  useEffect(() => {
    submit(async () => setCode(await keyring.recoveryCode()));
  }, []);

  return (
    <>
      <h1 ref={focusOnMount} tabIndex={-1}>
        Kode pemulihan
      </h1>
      <p>
        Dengan kode ini, chat lamamu bisa dibuka di perangkat baru walau semua perangkatmu hilang.
        Simpan di tempat aman, contohnya di aplikasi kata sandi atau di kertas.
      </p>
      {code && <p className="secret-code">{formatRecoveryCode(code)}</p>}
      <p className={error ? "hint is-error" : "hint"} role={error && "alert"}>
        {error ?? "Jangan berikan ke siapa pun. Chatara tidak pernah menanyakannya lewat chat."}
      </p>
      {code && (
        <button
          type="button"
          className="button"
          onClick={() =>
            submit(async () => {
              await navigator.clipboard.writeText(code);
              setIsCopied(true);
            })
          }
        >
          {isCopied ? "Tersalin" : "Salin kode"}
        </button>
      )}
      <button type="button" className="button button-quiet" onClick={onBack}>
        Kembali
      </button>
    </>
  );
}
