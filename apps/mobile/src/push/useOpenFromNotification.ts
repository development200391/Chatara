import { clearLastNotificationResponse, useLastNotificationResponse } from "expo-notifications";
import { usePathname, useRouter } from "expo-router";
import { useEffect } from "react";
import { showChat } from "../chat/showChat.ts";
import { useSession } from "../session.tsx";

/** Mengetuk notifikasi membuka chatnya, juga kalau aplikasinya baru dibuka dari sana. */
export function useOpenFromNotification() {
  const { user } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const response = useLastNotificationResponse();
  const id = response?.notification.request.content.data?.conversationId;

  useEffect(() => {
    // Halamannya baru ada setelah status login diketahui.
    if (user === undefined || typeof id !== "string") return;
    // Dihapus, supaya notifikasi berikutnya dari chat yang sama tetap dianggap baru.
    clearLastNotificationResponse();
    if (user?.name && pathname !== `/chat/${id}`) showChat(router, id);
  }, [user, id, pathname, router]);
}
