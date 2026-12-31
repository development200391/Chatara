import { type Calls, callNames } from "@chatara/client-core";
import { useCall } from "@chatara/client-core/react";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../theme.ts";
import { Icon } from "../ui/Icon.tsx";

/** Tombol telepon dan video call di atas chat 1-on-1. */
export function CallButtons({ calls, conversationId }: { calls: Calls; conversationId: string }) {
  const { text } = useTheme();
  const isBusy = useCall(calls) !== undefined;
  return (
    <View style={styles.buttons}>
      {(["voice", "video"] as const).map((kind) => (
        <Pressable
          key={kind}
          onPress={() => calls.start(conversationId, kind)}
          disabled={isBusy}
          accessibilityRole="button"
          accessibilityLabel={callNames[kind]}
          android_ripple={{ color: `${text}33`, radius: 24 }}
          style={[styles.button, isBusy && styles.disabled]}
        >
          <Icon name={kind === "voice" ? "phone" : "video"} color={text} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: "row", marginRight: -8 },
  button: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.6 },
});
