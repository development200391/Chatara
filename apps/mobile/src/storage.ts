import type { TokenStorage } from "@chatara/client-core";
import { type User, userSchema } from "@chatara/shared";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";

const write = (key: string, value: string | null) =>
  value === null ? deleteItemAsync(key) : setItemAsync(key, value);

export const refreshTokens: TokenStorage = {
  read: () => getItemAsync("refreshToken"),
  write: (token) => write("refreshToken", token),
};

/** Kunci yang menyegel semua kunci enkripsi di HP ini. */
export const deviceKey = {
  read: () => getItemAsync("deviceKey"),
  write: (key: string | null) => write("deviceKey", key),
};

/** Profil sendiri, supaya aplikasi bisa dibuka tanpa internet. */
export const savedUser = {
  async read(): Promise<User | null> {
    try {
      return userSchema.parse(JSON.parse((await getItemAsync("user")) ?? ""));
    } catch {
      return null;
    }
  },
  write: (user: User | null) => write("user", user && JSON.stringify(user)),
};

/** Pengumuman yang terakhir ditutup, supaya tidak ditampilkan lagi. */
export const readAnnouncement = {
  get: () => getItemAsync("readAnnouncement"),
  set: (text: string) => setItemAsync("readAnnouncement", text),
};

/** Ajakan menyalakan notifikasi. Setelah ditutup, tidak ditampilkan lagi. */
export const pushInvite = {
  isClosed: async () => (await getItemAsync("pushInviteClosed")) !== null,
  close: () => setItemAsync("pushInviteClosed", "1"),
};
