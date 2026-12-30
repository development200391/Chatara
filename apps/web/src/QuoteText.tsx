import type { Quote } from "@chatara/client-core";

/** Cuplikan pesan yang dibalas. */
export const QuoteText = ({ sender, text }: Quote) => (
  <span className="quote">
    {sender && <strong>{sender}</strong>}
    <span>{text}</span>
  </span>
);
