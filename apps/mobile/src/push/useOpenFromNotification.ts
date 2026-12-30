import { clearLastNotificationResponse, useLastNotificationResponse } from "expo-notifications";
import { usePathname, useRouter } from "expo-router";
import { useEffect } from "react";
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
    const chat = `/chat/${id}` as const;
    if (!user?.name || pathname === chat) return;
    // Tombol kembali dari chat ini selalu ke daftar chat.
    if (router.canDismiss()) router.dismissAll();
    router.push(chat);
  }, [user, id, pathname, router]);
}
