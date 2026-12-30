import { useState } from "react";
import type { Push } from "./push.ts";

const KEY = "chatara-nanti-notifikasi";

/** Ajakan menyalakan notifikasi, sampai dinyalakan atau ditutup. */
export function PushBanner({ status, busy, error, enable }: Push) {
  const [hidden, setHidden] = useState(() => localStorage.getItem(KEY) !== null);
  if (hidden || (status !== "off" && status !== "install")) return null;

  return (
    <section className="banner" aria-label="Notifikasi">
      <p>
        {status === "off"
          ? "Nyalakan notifikasi supaya tahu saat ada pesan baru."
          : "Mau dapat notifikasi? Ketuk tombol Bagikan, lalu pilih Tambah ke Layar Utama."}
      </p>
      {error && <p role="alert">{error}</p>}
      {status === "off" && (
        <button type="button" className="link" onClick={enable} disabled={busy}>
          Nyalakan
        </button>
      )}
      <button
        type="button"
        className="link"
        onClick={() => {
          localStorage.setItem(KEY, "1");
          setHidden(true);
        }}
      >
        Nanti
      </button>
    </section>
  );
}
