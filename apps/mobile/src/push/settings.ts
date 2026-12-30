import Constants from "expo-constants";
import { Linking } from "react-native";

/** Halaman notifikasi Chatara di pengaturan HP. */
export const openPushSettings = () =>
  Linking.sendIntent("android.settings.APP_NOTIFICATION_SETTINGS", [
    {
      key: "android.provider.extra.APP_PACKAGE",
      value: Constants.expoConfig?.android?.package ?? "",
    },
  ]);
