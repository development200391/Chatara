import { AppRegistry } from "react-native";
import { endHere, liveCalls } from "./live.ts";
import type { CallInfo } from "./native.ts";

/** Selesai begitu panggilannya berakhir. Selama belum, Android tidak menghentikan aplikasinya. */
const untilEnded = ({ id }: CallInfo) =>
  new Promise<void>((resolve) => {
    const calls = liveCalls();
    if (!calls) return resolve();
    const check = () => {
      const call = calls.current();
      if (call?.id === id && call.phase !== "ended") return;
      unsubscribe();
      resolve();
    };
    const unsubscribe = calls.subscribe(check);
    check();
  });

// Namanya dipakai juga di `CallService.kt`.
AppRegistry.registerHeadlessTask("ChataraKeepCall", () => untilEnded);
AppRegistry.registerHeadlessTask(
  "ChataraEndCall",
  () =>
    ({ id }: CallInfo) =>
      endHere(id),
);
