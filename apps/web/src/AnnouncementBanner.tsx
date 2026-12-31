import { useInfo } from "@chatara/client-core/react";
import { useState } from "react";
import { api } from "./api.ts";
import { useVisible } from "./useVisible.ts";

const KEY = "chatara-pengumuman-dibaca";

/** Pengumuman dari pengelola server, sampai ditutup. */
export function AnnouncementBanner() {
  const text = useInfo(api, useVisible())?.announcement;
  const [read, setRead] = useState(() => localStorage.getItem(KEY));
  if (!text || read === text) return null;

  return (
    <section className="banner" aria-label="Pengumuman">
      <p>{text}</p>
      <button
        type="button"
        className="link"
        onClick={() => {
          localStorage.setItem(KEY, text);
          setRead(text);
        }}
      >
        Mengerti
      </button>
    </section>
  );
}
