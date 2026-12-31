import { Linking } from "react-native";
import { API_URL } from "./config.ts";
import { Hint, Text } from "./ui/Text.tsx";

const open = (path: string) => () => {
  Linking.openURL(API_URL + path).catch(() => {});
};

/** Halamannya ada di versi web, di alamat yang sama dengan servernya. */
export function LegalLinks({ before }: { before: string }) {
  return (
    <Hint style={{ marginTop: 16 }}>
      {before}{" "}
      <Text accessibilityRole="link" onPress={open("/syarat")} style={linkStyle}>
        syarat layanan
      </Text>{" "}
      dan{" "}
      <Text accessibilityRole="link" onPress={open("/privasi")} style={linkStyle}>
        kebijakan privasi
      </Text>
      .
    </Hint>
  );
}

const linkStyle = { fontSize: 14, lineHeight: 21, textDecorationLine: "underline" } as const;
