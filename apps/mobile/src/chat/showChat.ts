import type { useRouter } from "expo-router";

/** Membuka chat tepat di atas daftar chat, jadi tombol kembali selalu menuju ke sana. */
export function showChat(router: ReturnType<typeof useRouter>, id: string) {
  if (router.canDismiss()) router.dismissAll();
  router.push(`/chat/${id}`);
}
