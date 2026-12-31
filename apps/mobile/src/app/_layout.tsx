import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { CallLayer } from "../calls/CallLayer.tsx";
import { ChatProvider, useChat } from "../chat/ChatProvider.tsx";
import { PushProvider } from "../push/PushProvider.tsx";
import { useOpenFromNotification } from "../push/useOpenFromNotification.ts";
import { SessionProvider, useSession } from "../session.tsx";
import { fontFamily, useTheme } from "../theme.ts";

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <SessionProvider>
      {/* Paling awal, karena yang dipasang terakhir yang berlaku: layar panggilan memakai warna lain. */}
      <StatusBar style="auto" />
      <ChatProvider>
        <PushProvider>
          <CallLayer>
            <Screens />
          </CallLayer>
        </PushProvider>
      </ChatProvider>
    </SessionProvider>
  );
}

/** Halaman yang boleh dibuka ditentukan dari status login. Perpindahannya otomatis. */
function Screens() {
  const { user } = useSession();
  const chat = useChat();
  const { bg, text } = useTheme();
  const hasProfile = Boolean(user?.name);
  const isOpen = chat?.keyState === "ready";
  const isReady = user !== undefined && (!hasProfile || chat !== undefined);

  useEffect(() => {
    if (isReady) SplashScreen.hide();
  }, [isReady]);

  useOpenFromNotification();

  if (!isReady) return null;
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: bg },
        headerStyle: { backgroundColor: bg },
        headerTintColor: text,
        headerTitleStyle: { fontFamily, fontWeight: "700" },
        headerShadowVisible: false,
      }}
    >
      <Stack.Protected guard={hasProfile && isOpen}>
        <Stack.Screen name="index" options={{ title: "Chat" }} />
        <Stack.Screen name="chat/[id]" options={{ title: "" }} />
        <Stack.Screen name="new" options={{ title: "Chat baru" }} />
        <Stack.Screen name="new-group" options={{ title: "Grup baru" }} />
        <Stack.Screen name="group/[id]/index" options={{ title: "Info grup" }} />
        <Stack.Screen name="group/[id]/title" options={{ title: "Ubah judul" }} />
        <Stack.Screen name="group/[id]/people" options={{ title: "Tambah anggota" }} />
        <Stack.Screen name="contact/[id]" options={{ title: "Info kontak" }} />
        <Stack.Screen name="account" options={{ title: "Akun" }} />
        <Stack.Screen name="profile" options={{ title: "Ubah profil" }} />
        <Stack.Screen name="devices" options={{ title: "Perangkat yang masuk" }} />
        <Stack.Screen name="link" options={{ title: "Hubungkan perangkat" }} />
        <Stack.Screen name="recovery" options={{ title: "Kode pemulihan" }} />
        <Stack.Screen name="delete-account" options={{ title: "Hapus akun" }} />
      </Stack.Protected>
      <Stack.Protected guard={hasProfile && !isOpen}>
        <Stack.Screen name="unlock" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={user !== null && !hasProfile}>
        <Stack.Screen name="welcome" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={user === null}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}
