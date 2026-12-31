import { useHeaderHeight } from "expo-router/react-navigation";
import { useCallLayout } from "../calls/CallLayer.tsx";

/** Jarak dari tepi atas layar ke isi halamannya. Dibutuhkan saat keyboard muncul. */
export const useContentTop = () => useHeaderHeight() + useCallLayout().barHeight;
