import { createLinkKeys, isOffline, type LinkKeys } from "@chatara/client-core";
import { useSubmit } from "@chatara/client-core/react";
import { type Link, linkToQr, type SharedAccount, type User } from "@chatara/shared";
import { useEffect, useMemo, useState } from "react";
import { encode } from "uqr";
import { api } from "./api.ts";
import { openCrypto } from "./crypto.ts";
import { openStore } from "./store.ts";

const ASK_EVERY_MS = 2000;

type Request = Link & { keys: LinkKeys };

async function createRequest(): Promise<Request> {
  const keys = createLinkKeys((await openCrypto()).device);
  return { ...(await api.createLink()), keys };
}

async function saveAccount(userId: string, keys: LinkKeys, account: SharedAccount) {
  const store = openStore(userId);
  try {
    await keys.accept(store.keys, account);
  } catch {
    // Sudah terlanjur masuk. Kuncinya nanti diminta lewat kode pemulihan.
  } finally {
    store.close();
  }
}

/** Menanyakan ke server berulang kali sampai disetujui di HP. Hasilnya fungsi untuk berhenti. */
function waitForApproval(
  { keys, ...link }: Request,
  onLogin: (user: User) => void,
  onFail: (error: unknown) => void,
) {
  let isStopped = false;
  let timer = setTimeout(ask, ASK_EVERY_MS);

  async function ask() {
    try {
      const claimed = await api.claimLink(link);
      // Tetap masuk walau baru saja berhenti, karena sesinya sudah dibuat di server.
      if (claimed) {
        const { user, account } = claimed;
        await saveAccount(user.id, keys, account);
        return onLogin(user);
      }
    } catch (error) {
      if (!isOffline(error)) {
        if (!isStopped) onFail(error);
        return;
      }
    }
    if (!isStopped) timer = setTimeout(ask, ASK_EVERY_MS);
  }

  return () => {
    isStopped = true;
    clearTimeout(timer);
  };
}

interface QrLoginProps {
  onLogin: (user: User) => void;
  onBack: () => void;
}

export function QrLogin({ onLogin, onBack }: QrLoginProps) {
  const [link, setLink] = useState<Request>();
  const { busy, error, submit } = useSubmit();

  const show = () => submit(async () => setLink(await createRequest()));

  // biome-ignore lint/correctness/useExhaustiveDependencies: cukup diminta sekali saat dibuka
  useEffect(() => {
    show();
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya kode baru yang memulai lagi
  useEffect(() => {
    if (!link) return;
    return waitForApproval(link, onLogin, (reason) => {
      setLink(undefined);
      submit(() => Promise.reject(reason));
    });
  }, [link]);

  return (
    <>
      <h1>Masuk lewat HP</h1>
      <ol className="steps">
        <li>Buka Chatara di HP yang sudah masuk.</li>
        <li>Ketuk Akun, lalu Perangkat yang masuk.</li>
        <li>Ketuk Hubungkan perangkat, lalu arahkan kamera ke kode QR ini.</li>
      </ol>
      {link && <QrCode text={linkToQr({ ...link.keys, code: link.code })} />}
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
      {!link && (
        <button type="button" className="button" onClick={show} disabled={busy}>
          {busy ? "Membuat kode QR" : "Tampilkan kode QR"}
        </button>
      )}
      <button type="button" className="button button-quiet" onClick={onBack}>
        Masuk dengan nomor HP
      </button>
    </>
  );
}

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const { data, size } = encode(text, { border: 0 });
    const squares = data.flatMap((row, y) =>
      row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")),
    );
    return { size, path: squares.join("") };
  }, [text]);

  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Kode QR untuk masuk">
      <path d={path} />
    </svg>
  );
}
