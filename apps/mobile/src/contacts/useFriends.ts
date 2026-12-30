import { type Friend, messageOf } from "@chatara/client-core";
import type { User } from "@chatara/shared";
import { getPermissionsAsync, requestPermissionsAsync } from "expo-contacts";
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { findFriends } from "./friends.ts";

/** `blocked` berarti Android tidak mau bertanya lagi, jadi izinnya harus lewat pengaturan. */
type Access = "granted" | "ask" | "blocked";

export type Contacts = ReturnType<typeof useFriends>;

/** Teman dari buku kontak HP. Dicari sendiri begitu izinnya ada. */
export function useFriends({ phone }: User) {
  const [access, setAccess] = useState<Access>();
  const [friends, setFriends] = useState<Friend[]>();
  const [error, setError] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    async (fresh = false) => {
      const { granted, canAskAgain } = await getPermissionsAsync();
      setAccess(granted ? "granted" : canAskAgain ? "ask" : "blocked");
      if (!granted) return;
      try {
        setFriends(await findFriends(phone, fresh));
        setError(undefined);
      } catch (reason) {
        setError(messageOf(reason));
      }
    },
    [phone],
  );

  useEffect(() => {
    load();
    // Izin dan isi kontak bisa berubah selama pengguna pergi ke aplikasi lain.
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") load();
    });
    return () => subscription.remove();
  }, [load]);

  return {
    access,
    friends,
    error,
    refreshing,
    async allow() {
      await requestPermissionsAsync();
      await load();
    },
    async refresh() {
      setRefreshing(true);
      await load(true);
      setRefreshing(false);
    },
  };
}
