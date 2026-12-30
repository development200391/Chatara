const paths = {
  add: "M12 5v14M5 12h14",
  microphone:
    "M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4zM6 11.5a6 6 0 0 0 12 0M12 17.5V21",
  play: "M8.5 6v12l9.5-6z",
  pause: "M8.5 6v12M15.5 6v12",
  download: "M12 5v13M6.5 12.5 12 18l5.5-5.5",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  more: "M6 12h.01M12 12h.01M18 12h.01",
};

export const Icon = ({ name }: { name: keyof typeof paths }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={`icon is-${name}`}>
    <path d={paths[name]} />
  </svg>
);
