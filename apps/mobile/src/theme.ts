import { useColorScheme } from "react-native";

export const kunyit = "#FFB52E";
export const malam = "#1F0A1A";

// Sama dengan warna di apps/web/src/styles.css.
const light = {
  bg: "#FFFFFF",
  text: malam,
  textSoft: "#6B5265",
  ask: "#5A1846",
  pending: "#EFE7EC",
  line: "#8F7688",
  error: "#B3261E",
};

const dark: typeof light = {
  bg: malam,
  text: "#FFFFFF",
  textSoft: "#C9B3C2",
  ask: "#7A2A61",
  pending: "#3A2033",
  line: "#A68A9D",
  error: "#FFB4AB",
};

export const useDark = () => useColorScheme() === "dark";
export const useTheme = () => (useDark() ? dark : light);

/** Ditanam ke aplikasi lewat plugin expo-font di app.json, dengan tebal 400, 600, dan 700. */
export const fontFamily = "Plus Jakarta Sans";
