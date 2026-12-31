import { useSecondsUntil, useSubmit } from "@chatara/client-core/react";
import { formatPhone, normalizePhone, type User } from "@chatara/shared";
import { type SubmitEvent, useState } from "react";
import { api } from "./api.ts";
import { Field, focusOnMount } from "./Field.tsx";
import { LegalLinks } from "./LegalLinks.tsx";
import { QrLogin } from "./QrLogin.tsx";

const PHONE_QUESTION = "Nomor HP kamu berapa?";
const CODE_LENGTH = 6;

interface Sent {
  phone: string;
  /** Kapan boleh minta kode baru, dalam milidetik. */
  resendAt: number;
}

async function sendCode(phone: string): Promise<Sent> {
  const { resendIn } = await api.requestOtp(phone);
  return { phone, resendAt: Date.now() + resendIn * 1000 };
}

export function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  const [phoneInput, setPhoneInput] = useState("");
  const [sent, setSent] = useState<Sent>();
  const [step, setStep] = useState<"phone" | "code" | "qr">("phone");

  function handleSent(next: Sent) {
    setSent(next);
    setStep("code");
  }

  if (step === "qr") return <QrLogin onLogin={onLogin} onBack={() => setStep("phone")} />;
  return (
    <>
      <h1>Masuk atau daftar</h1>
      {step === "code" && sent ? (
        <CodeStep
          sent={sent}
          onResent={setSent}
          onBack={() => setStep("phone")}
          onLogin={onLogin}
        />
      ) : (
        <PhoneStep
          value={phoneInput}
          onChange={setPhoneInput}
          sent={sent}
          onSent={handleSent}
          onUseQr={() => setStep("qr")}
        />
      )}
    </>
  );
}

interface PhoneStepProps {
  value: string;
  onChange: (value: string) => void;
  sent: Sent | undefined;
  onSent: (sent: Sent) => void;
  onUseQr: () => void;
}

function PhoneStep({ value, onChange, sent, onSent, onUseQr }: PhoneStepProps) {
  const { busy, error, setError, submit } = useSubmit();

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    const phone = normalizePhone(value);
    if (!phone) {
      setError("Nomornya belum benar. Contoh: 0812 3456 7890.");
      return;
    }
    // Kode untuk nomor ini baru saja dikirim, jadi cukup kembali ke langkah berikutnya.
    if (sent?.phone === phone && Date.now() < sent.resendAt) {
      onSent(sent);
      return;
    }
    submit(async () => onSent(await sendCode(phone)));
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Field
        ref={focusOnMount}
        question={PHONE_QUESTION}
        hint="Nomor di luar Indonesia diawali tanda +, contoh +60."
        error={error}
        type="tel"
        autoComplete="tel"
        placeholder="0812 3456 7890"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        readOnly={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Mengirim kode" : "Minta kode"}
      </button>
      <button type="button" className="button button-quiet" onClick={onUseQr} disabled={busy}>
        Masuk lewat HP dengan kode QR
      </button>
      <p className="legal">
        Dengan melanjutkan, kamu menyetujui <LegalLinks />.
      </p>
    </form>
  );
}

interface CodeStepProps {
  sent: Sent;
  onResent: (sent: Sent) => void;
  onBack: () => void;
  onLogin: (user: User) => void;
}

function CodeStep({ sent, onResent, onBack, onLogin }: CodeStepProps) {
  const [code, setCode] = useState("");
  const { busy, error, setError, submit } = useSubmit();
  const wait = useSecondsUntil(sent.resendAt);

  function login(value: string) {
    if (value.length < CODE_LENGTH) {
      setError("Kodenya 6 angka.");
      return;
    }
    submit(async () => {
      try {
        onLogin(await api.verifyOtp(sent.phone, value));
      } catch (reason) {
        setCode("");
        throw reason;
      }
    });
  }

  function handleChange(value: string) {
    const digits = value.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits.length === CODE_LENGTH && digits !== code) login(digits);
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        login(code);
      }}
      noValidate
    >
      <div className="row">
        <p className="bubble bubble-ask">{PHONE_QUESTION}</p>
        <p className="bubble bubble-answer is-ok">{formatPhone(sent.phone)}</p>
        <button type="button" className="link" onClick={onBack} disabled={busy}>
          Ganti nomor
        </button>
      </div>
      <Field
        ref={focusOnMount}
        question="Kode 6 angka sudah dikirim ke nomor itu. Apa kodenya?"
        hint={
          import.meta.env.DEV ? "Mode pengembangan: kodenya tampil di terminal server." : undefined
        }
        error={error}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="000000"
        data-code
        value={code}
        onChange={(event) => handleChange(event.target.value)}
        readOnly={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Mengecek kode" : "Masuk"}
      </button>
      <button
        type="button"
        className="button button-quiet"
        disabled={busy || wait > 0}
        onClick={() => submit(async () => onResent(await sendCode(sent.phone)))}
      >
        {wait > 0 ? `Kirim ulang dalam ${wait} detik` : "Kirim ulang kode"}
      </button>
    </form>
  );
}
