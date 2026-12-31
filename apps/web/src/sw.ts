import type { PushNotice } from "@chatara/shared";

declare const self: ServiceWorkerGlobalScope;

// Diisi oleh serviceWorker.ts. Saat pengembangan daftarnya kosong, jadi tidak ada yang disimpan.
declare const __FILES__: string[];
declare const __VERSION__: string;

const CACHE = `halaman-${__VERSION__}`;
const SLOW_MS = 3000;
/** Sama dengan `RING_SECONDS`. File ini berdiri sendiri, jadi tidak bisa mengimpornya. */
const RING_MS = 45_000;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  // Melewati cache HTTP, supaya yang disimpan pasti dari versi yang sama.
  const files = __FILES__.map((file) => new Request(file, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(files)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(removeOldVersions().then(() => self.clients.claim()));
});

async function removeOldVersions() {
  for (const name of await caches.keys()) {
    if (name !== CACHE) await caches.delete(name);
  }
}

self.addEventListener("fetch", (event) => {
  const { pathname, origin } = new URL(event.request.url);
  // Yang lain, contohnya permintaan ke API, langsung ke jaringan.
  if (origin !== self.location.origin || !__FILES__.includes(pathname)) return;
  event.respondWith(pathname === "/" ? openPage() : openFile(event.request));
});

/** Selalu versi terbaru. Yang tersimpan hanya dipakai kalau jaringannya mati atau lambat. */
async function openPage() {
  const saved = await caches.match("/");
  try {
    const signal = saved ? AbortSignal.timeout(SLOW_MS) : null;
    const response = await fetch("/", { signal });
    return response.ok ? response : (saved ?? response);
  } catch {
    return saved ?? Response.error();
  }
}

/** Nama filenya berubah setiap isinya berubah, jadi yang tersimpan tidak pernah usang. */
const openFile = async (request: Request) =>
  (await caches.match(request, { ignoreVary: true })) ?? fetch(request);

self.addEventListener("push", (event) => {
  if (event.data) event.waitUntil(notify(event.data.json()));
});

function describe({ kind, state }: NonNullable<PushNotice["call"]>) {
  const name = kind === "video" ? "Panggilan video" : "Panggilan suara";
  return `${name} ${state === "ringing" ? "masuk" : "tak terjawab"}`;
}

/** Satu notifikasi untuk setiap chat, dengan jumlah pesan barunya atau kabar panggilannya. */
async function notify({ conversationId, title, call }: PushNotice) {
  const { registration } = self;
  const [previous] = await registration.getNotifications({ tag: conversationId });
  const count = (previous?.data.count ?? 0) + (call ? 0 : 1);
  const isRinging = call?.state === "ringing";
  const options = {
    body: call ? describe(call) : count === 1 ? "Pesan baru" : `${count} pesan baru`,
    icon: "/icon-web-192.png",
    tag: conversationId,
    // Belum ada di tipe TypeScript. Tanpa ini, pesan kedua dan seterusnya tidak berbunyi.
    renotify: true,
    requireInteraction: isRinging,
    data: { conversationId, count, isRinging },
  };
  await registration.showNotification(title, options);
  if (!isRinging) return;

  // Kalau diangkat di perangkat lain, tidak ada kabar yang menggantikannya.
  await new Promise((resolve) => setTimeout(resolve, RING_MS));
  const [current] = await registration.getNotifications({ tag: conversationId });
  if (current?.data.isRinging) current.close();
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openChat(event.notification.data.conversationId));
});

async function openChat(id: string) {
  const [page] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (page) {
    page.postMessage({ openChat: id });
    await page.focus();
  } else {
    await self.clients.openWindow(`/#/chat/${id}`);
  }
}
