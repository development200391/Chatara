import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

function subscribe(onChange: () => void) {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
}

/** Aplikasinya sedang tampil di layar. */
export const useActive = () =>
  useSyncExternalStore(subscribe, () => AppState.currentState === "active");
