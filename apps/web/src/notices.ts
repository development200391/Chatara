import type { PushNotice } from "@chatara/shared";
import { desktop } from "./desktop.ts";
import { paths } from "./route.ts";

/** Notifikasi yang masih tampil, satu untuk setiap chat. */
const shown = new Map<string, { notification: Notification; count: number }>();

/** Untuk aplikasi desktop, yang tidak punya service worker. Isinya sama dengan di `sw.ts`. */
export function showNotice({ conversationId, title }: PushNotice) {
  const previous = shown.get(conversationId);
  const count = (previous?.count ?? 0) + 1;
  previous?.notification.close();
  const notification = new Notification(title, {
    body: count === 1 ? "Pesan baru" : `${count} pesan baru`,
    icon: "/icon-web-192.png",
  });
  notification.onclick = () => {
    window.location.hash = paths.chat(conversationId);
    desktop?.show();
  };
  shown.set(conversationId, { notification, count });
}

/** Menghapus notifikasi dari satu chat, atau semuanya. */
export function closeNotices(conversationId?: string) {
  for (const id of conversationId ? [conversationId] : [...shown.keys()]) {
    shown.get(id)?.notification.close();
    shown.delete(id);
  }
}
