import { type ComponentProps, useId } from "react";

interface FieldProps extends ComponentProps<"input"> {
  question: string;
  hint?: string | undefined;
  error?: string | undefined;
}

/** Pertanyaan dari Chatara di kiri, tempat menjawab di kanan. */
export function Field({ question, hint, error, ...input }: FieldProps) {
  const id = useId();
  const note = error ?? hint;

  return (
    <div className="row">
      <label className="bubble bubble-ask" htmlFor={id}>
        {question}
      </label>
      <input
        {...input}
        id={id}
        className="bubble bubble-input"
        aria-invalid={error !== undefined}
        aria-describedby={note ? `${id}-note` : undefined}
      />
      {note && (
        <p id={`${id}-note`} className={error ? "hint is-error" : "hint"} role={error && "alert"}>
          {note}
        </p>
      )}
    </div>
  );
}

/** Dipakai sebagai `ref`, supaya pengguna bisa langsung mengetik saat langkahnya berganti. */
export const focusOnMount = (element: HTMLInputElement | null) => {
  element?.focus();
};
