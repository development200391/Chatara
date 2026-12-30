import { useSubmit } from "@chatara/client-core/react";
import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { desktop } from "./desktop.ts";
import { closeNotices } from "./notices.ts";
import { paths } from "./route.ts";

/** `install`: di iPhone, notifikasi baru bisa setelah Chatara ada di layar utama. */
type PushStatus = "unavailable" | "install" | "blocked" | "off" | "on";

// iPad mengaku sebagai Mac, bedanya hanya di layar sentuhnya.
const isIos = () =>
  /iPhone|iPad/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

const toBytes = (base64url: string) =>
  Uint8Array.from(atob(base64url.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
    char.charCodeAt(0),
  );

const isSame = (a: ArrayBuffer | null, b: Uint8Array) =>
  a !== null && new Uint8Array(a).join() === b.join();

/** Berlangganan ke layanan push milik browser, lalu mendaftarkannya ke server. */
async function subscribe(webKey: string) {
  const { pushManager } = await navigator.serviceWorker.ready;
  const key = toBytes(webKey);
  let subscription = await pushManager.getSubscription();
  if (subscription && !isSame(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Langganan push tidak lengkap");
  const { p256dh, auth } = keys;
  await api.savePushTarget({ type: "web", endpoint, keys: { p256dh, auth } });
}

/** Browser ini tidak menerima notifikasi lagi, dan yang masih tampil dihapus. */
export async function unsubscribe() {
  if (desktop) return closeNotices();
  const registration = await navigator.serviceWorker?.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  await subscription?.unsubscribe();
  await closeNotifications();
}

async function start(): Promise<PushStatus> {
  // Aplikasi desktop menampilkan notifikasinya sendiri, tanpa layanan push.
  if (desktop) return "unavailable";
  const { webKey } = await api.getPushConfig();
  if (!webKey) return "unavailable";
  if (!("PushManager" in window)) return isIos() ? "install" : "unavailable";
  if (Notification.permission === "denied") return "blocked";
  const { pushManager } = await navigator.serviceWorker.ready;
  if (!(await pushManager.getSubscription())) return "off";
  // Didaftarkan ulang, karena browser bisa mengganti alamatnya kapan saja.
  await subscribe(webKey);
  return "on";
}

/** Notifikasi di browser ini. `status` kosong selama belum diketahui. */
export function usePush(online: boolean) {
  const [status, setStatus] = useState<PushStatus>();
  const { busy, error, submit } = useSubmit();

  useEffect(() => {
    if (online) start().then(setStatus, () => {});
  }, [online]);

  return {
    status,
    busy,
    error,
    /** Harus langsung dari ketukan pengguna, karena browser menolak permintaan izin yang lain. */
    enable: () =>
      submit(async () => {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setStatus(permission === "denied" ? "blocked" : "off");
          return;
        }
        const { webKey } = await api.getPushConfig();
        if (webKey) await subscribe(webKey);
        setStatus(webKey ? "on" : "unavailable");
      }),
    disable: () =>
      submit(async () => {
        await api.removePushTarget();
        await unsubscribe();
        setStatus("off");
      }),
  };
}

export type Push = ReturnType<typeof usePush>;

/** Menghapus notifikasi dari satu chat, atau semuanya. */
export async function closeNotifications(conversationId = "") {
  if (desktop) return closeNotices(conversationId);
  const registration = await navigator.serviceWorker?.getRegistration();
  const shown = await registration?.getNotifications({ tag: conversationId });
  for (const notification of shown ?? []) notification.close();
}

/** Dipanggil sekali saat halaman dibuka. */
export function startServiceWorker() {
  // Tidak ada di browser lama dan di alamat tanpa HTTPS. Aplikasi desktop tidak membutuhkannya,
  // karena halamannya sudah ada di komputer.
  if (desktop || !navigator.serviceWorker) return;
  // Saat pengembangan, Vite menyajikannya sebagai modul.
  const type = import.meta.env.DEV ? "module" : "classic";
  navigator.serviceWorker.register("/sw.js", { type }).catch(console.error);
  navigator.serviceWorker.addEventListener("message", ({ data }) => {
    if (data?.openChat) window.location.hash = paths.chat(data.openChat);
  });
}
