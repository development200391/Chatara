import { useSecondsUntil, useSubmit } from "@chatara/client-core/react";
import { formatPhone, normalizePhone } from "@chatara/shared";
import { useCallback, useEffect, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import { api } from "../api.ts";
import { LegalLinks } from "../LegalLinks.tsx";
import { useSession } from "../session.tsx";
import { Bubble } from "../ui/Bubble.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/Field.tsx";
import { Logo, Screen } from "../ui/Screen.tsx";
import { Title } from "../ui/Text.tsx";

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

export default function LoginScreen() {
  const [phoneInput, setPhoneInput] = useState("");
  const [sent, setSent] = useState<Sent>();
  const [step, setStep] = useState<"phone" | "code">("phone");

  function handleSent(next: Sent) {
    setSent(next);
    setStep("code");
  }
  const handleBack = useCallback(() => setStep("phone"), []);

  return (
    <Screen>
      <Logo />
      <Title style={styles.title}>Masuk atau daftar</Title>
      {step === "code" && sent ? (
        <CodeStep sent={sent} onResent={setSent} onBack={handleBack} />
      ) : (
        <PhoneStep value={phoneInput} onChange={setPhoneInput} sent={sent} onSent={handleSent} />
      )}
    </Screen>
  );
}

interface PhoneStepProps {
  value: string;
  onChange: (value: string) => void;
  sent: Sent | undefined;
  onSent: (sent: Sent) => void;
}

function PhoneStep({ value, onChange, sent, onSent }: PhoneStepProps) {
  const { busy, error, setError, submit } = useSubmit();

  function handleSubmit() {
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
    <>
      <Field
        question={PHONE_QUESTION}
        hint="Nomor di luar Indonesia diawali tanda +, contoh +60."
        error={error}
        autoFocus
        keyboardType="phone-pad"
        autoComplete="tel"
        placeholder="0812 3456 7890"
        value={value}
        onChangeText={onChange}
        onSubmitEditing={handleSubmit}
        submitBehavior="submit"
      />
      <Button
        title={busy ? "Mengirim kode" : "Minta kode"}
        onPress={handleSubmit}
        disabled={busy}
      />
      <LegalLinks before="Dengan melanjutkan, kamu menyetujui" />
    </>
  );
}

interface CodeStepProps {
  sent: Sent;
  onResent: (sent: Sent) => void;
  onBack: () => void;
}

function CodeStep({ sent, onResent, onBack }: CodeStepProps) {
  const { setUser } = useSession();
  const [code, setCode] = useState("");
  const { busy, error, setError, submit } = useSubmit();
  const wait = useSecondsUntil(sent.resendAt);

  // Tombol kembali di HP kembali ke pengisian nomor, bukan menutup aplikasi.
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, [onBack]);

  function login(value: string) {
    if (value.length < CODE_LENGTH) {
      setError("Kodenya 6 angka.");
      return;
    }
    submit(async () => {
      try {
        setUser(await api.verifyOtp(sent.phone, value));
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
    <>
      <View style={styles.row}>
        <Bubble from="ask">{PHONE_QUESTION}</Bubble>
        <Bubble from="answer" done>
          {formatPhone(sent.phone)}
        </Bubble>
        <View style={styles.right}>
          <Button kind="link" title="Ganti nomor" onPress={onBack} disabled={busy} />
        </View>
      </View>
      <Field
        question="Kode 6 angka sudah dikirim ke nomor itu. Apa kodenya?"
        hint={__DEV__ ? "Mode pengembangan: kodenya tampil di terminal server." : undefined}
        error={error}
        autoFocus
        isCode
        keyboardType="number-pad"
        autoComplete="sms-otp"
        placeholder="000000"
        value={code}
        onChangeText={handleChange}
        onSubmitEditing={() => login(code)}
        submitBehavior="submit"
      />
      <Button
        title={busy ? "Mengecek kode" : "Masuk"}
        onPress={() => login(code)}
        disabled={busy}
      />
      <Button
        kind="quiet"
        title={wait > 0 ? `Kirim ulang dalam ${wait} detik` : "Kirim ulang kode"}
        onPress={() => submit(async () => onResent(await sendCode(sent.phone)))}
        disabled={busy || wait > 0}
      />
    </>
  );
}

const styles = StyleSheet.create({
  title: { marginBottom: 24 },
  row: { gap: 10, marginBottom: 20 },
  right: { alignSelf: "flex-end" },
});
