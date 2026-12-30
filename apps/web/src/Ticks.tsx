import { type Progress, progressLabels, tickMarks } from "@chatara/client-core";

export function Ticks({ progress }: { progress: Progress }) {
  const marks = tickMarks[progress];
  const label = progressLabels[progress];
  return (
    marks && (
      <span
        className={progress === "read" ? "ticks is-read" : "ticks"}
        role="img"
        aria-label={label}
        title={label}
      >
        {marks}
      </span>
    )
  );
}
