import { TEXT_MAX } from "@chatara/client-core";
import type { RefObject } from "react";
import { StyleSheet, TextInput, type TextInputInstance } from "react-native";
import { fontFamily, useTheme } from "../theme.ts";

interface MessageInputProps {
  ref?: RefObject<TextInputInstance | null>;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}

/** Kotak tulis yang tingginya mengikuti isinya. */
export function MessageInput({ ref, label, value, onChange, autoFocus }: MessageInputProps) {
  const theme = useTheme();
  return (
    <TextInput
      ref={ref}
      accessibilityLabel={label}
      placeholder="Tulis pesan"
      placeholderTextColor={theme.textSoft}
      cursorColor={theme.text}
      multiline
      autoFocus={autoFocus}
      maxLength={TEXT_MAX}
      value={value}
      onChangeText={onChange}
      style={[styles.input, { color: theme.text, borderColor: theme.line }]}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 160,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderWidth: 2,
    borderRadius: 24,
    fontFamily,
    fontSize: 16,
  },
});
