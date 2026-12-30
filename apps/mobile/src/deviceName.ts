import { Platform } from "react-native";

/** Nama yang mudah dikenali di daftar perangkat, contoh "Samsung SM-A556E". */
export function deviceName(): string {
  if (Platform.OS !== "android") return Platform.OS;
  const { Manufacturer, Model } = Platform.constants;
  const maker = Manufacturer.charAt(0).toUpperCase() + Manufacturer.slice(1);
  const name = Model.toLowerCase().startsWith(maker.toLowerCase()) ? Model : `${maker} ${Model}`;
  return name.slice(0, 60);
}
