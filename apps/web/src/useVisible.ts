import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** Tab ini sedang terlihat. */
export const useVisible = () =>
  useSyncExternalStore(subscribe, () => document.visibilityState === "visible");
