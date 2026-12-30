import type { SyntheticEvent } from "react";

/** Menghentikan suara dan video lain, supaya tidak terdengar bersamaan. */
export function playOnly({ currentTarget }: SyntheticEvent<HTMLMediaElement>) {
  for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) {
    if (other !== currentTarget) other.pause();
  }
}
