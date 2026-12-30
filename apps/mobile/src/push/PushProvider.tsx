import { useSubmit } from "@chatara/client-core/react";
import {
  AndroidImportance,
  dismissAllNotificationsAsync,
  getDevicePushTokenAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
} from "expo-notifications";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { api } from "../api.ts";
import { useChat } from "../chat/ChatProvider.tsx";
import { useSession } from "../session.tsx";
import { useActive } from "../useActive.ts";
import { openPushSettings } from "./settings.ts";

type PushStatus = "unavailable" | "off" | "on";

interface Push {
  /** Kosong selama belum diketahui. */
  status: PushStatus | undefined;
  busy: boolean;
  error: string | undefined;
  enable: () => void;
}

const PushContext = createContext<Push | undefined>(undefined);

export function usePush(): Push {
  const push = useContext(PushContext);
  if (!push) throw new Error("usePush dipakai di luar PushProvider");
  return push;
}

/** Mendaftarkan HP ini ke server, kalau notifikasinya diizinkan. */
async function register(): Promise<PushStatus> {
  const { android } = await api.getPushConfig();
  if (!android) return "unavailable";
  // Id-nya sama dengan `channelId` yang dikirim server.
  await setNotificationChannelAsync("chat", {
    name: "Pesan baru",
    importance: AndroidImportance.HIGH,
  });
  const { granted } = await getPermissionsAsync();
  if (!granted) return "off";
  // Didaftarkan ulang setiap kali, karena Google bisa mengganti tokennya kapan saja.
  const { data: token } = await getDevicePushTokenAsync();
  await api.savePushTarget({ type: "android", token });
  return "on";
}

async function askPermission() {
  const { granted, canAskAgain } = await getPermissionsAsync();
  if (granted) return;
  // Setelah dua kali ditolak, Android tidak menampilkan pertanyaannya lagi.
  if (canAskAgain) await requestPermissionsAsync();
  else await openPushSettings();
}

/** Notifikasi di HP ini, selama pengguna login. */
export function PushProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const online = useChat()?.online ?? false;
  const active = useActive();
  const [status, setStatus] = useState<PushStatus>();
  const { busy, error, submit } = useSubmit();

  // Dicek lagi setiap aplikasinya dibuka, karena izinnya bisa diubah di pengaturan HP.
  useEffect(() => {
    if (online && active) register().then(setStatus, () => {});
  }, [online, active]);

  useEffect(() => {
    if (user === null) dismissAllNotificationsAsync().catch(() => {});
  }, [user]);

  const enable = () =>
    submit(async () => {
      await askPermission();
      setStatus(await register());
    });

  return <PushContext value={{ status, busy, error, enable }}>{children}</PushContext>;
}
