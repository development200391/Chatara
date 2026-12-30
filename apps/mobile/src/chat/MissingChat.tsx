import { StyleSheet } from "react-native";
import { Late } from "../ui/Late.tsx";
import { Hint } from "../ui/Text.tsx";

export function MissingChat() {
  return (
    <Late>
      <Hint style={styles.missing}>Chat ini belum ada di HP ini.</Hint>
    </Late>
  );
}

const styles = StyleSheet.create({
  missing: { flex: 1, padding: 24, textAlign: "center", textAlignVertical: "center" },
});
