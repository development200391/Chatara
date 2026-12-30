import { type User, userSchema } from "@chatara/shared";

const KEY = "chatara-akun";

/** Profil sendiri, supaya chat yang tersimpan tetap bisa dibuka saat offline. */
export const savedUser = {
  read(): User | undefined {
    try {
      return userSchema.safeParse(JSON.parse(localStorage.getItem(KEY) ?? "null")).data;
    } catch {
      return undefined;
    }
  },
  write(user: User) {
    try {
      localStorage.setItem(KEY, JSON.stringify(user));
    } catch {
      // Penyimpanannya penuh atau dimatikan. Hanya tidak bisa dibuka saat offline.
    }
  },
  remove() {
    localStorage.removeItem(KEY);
  },
};
