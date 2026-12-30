import { useEffect, useState } from "react";
import { desktop } from "./desktop.ts";

/** Muncul di aplikasi desktop setelah versi baru selesai diunduh. */
export function UpdateBanner() {
  const [isReady, setIsReady] = useState(false);
  useEffect(() => {
    desktop?.whenUpdateReady().then(() => setIsReady(true));
  }, []);
  if (!isReady) return null;

  return (
    <section className="banner" aria-label="Versi baru">
      <p>Versi baru Chatara sudah siap dipasang.</p>
      <button type="button" className="link" onClick={() => desktop?.restart()}>
        Mulai ulang
      </button>
    </section>
  );
}
