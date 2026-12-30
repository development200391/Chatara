import { useId, useState } from "react";
import { StyleSheet, TextInput, type TextInputProps, View } from "react-native";
import { fontFamily, kunyit, useTheme } from "../theme.ts";
import { Bubble, bubble } from "./Bubble.tsx";
import { Hint } from "./Text.tsx";

interface FieldProps extends Omit<TextInputProps, "style"> {
  question: string;
  hint?: string | undefined;
  error?: string | undefined;
  /** Angka besar dan renggang, untuk kode dari SMS. */
  isCode?: boolean;
}

/** Pertanyaan dari Chatara di kiri, tempat menjawab di kanan. */
export function Field({ question, hint, error, isCode = false, ...input }: FieldProps) {
  const id = useId();
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const note = error ?? hint;
  const border = focused ? theme.text : theme.line;

  return (
    <View style={styles.row}>
      <Bubble from="ask" nativeID={id}>
        {question}
      </Bubble>
      <TextInput
        {...input}
        accessibilityLabelledBy={id}
        accessibilityHint={note}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        cursorColor={theme.text}
        selectionColor={`${kunyit}80`}
        placeholderTextColor={`${theme.textSoft}BF`}
        style={[
          bubble.base,
          bubble.answer,
          styles.input,
          { color: theme.text, borderColor: error ? theme.error : border },
          isCode && styles.code,
          // Contoh isian dibuat tipis, supaya tidak dikira sudah terisi.
          !input.value && styles.empty,
        ]}
      />
      {note && (
        <Hint isError={error !== undefined} style={styles.note}>
          {note}
        </Hint>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: 10, marginBottom: 20 },
  input: {
    width: "85%",
    minHeight: 48,
    borderWidth: 2,
    fontFamily,
    fontSize: 16,
    fontWeight: "600",
  },
  code: { fontSize: 22, letterSpacing: 8, fontVariant: ["tabular-nums"] },
  empty: { fontWeight: "400" },
  note: { alignSelf: "flex-end", width: "85%", paddingHorizontal: 20 },
});
