import { type ReactNode, useEffect, useState } from "react";

/** Isinya baru tampil setelah sebentar, supaya tidak berkedip saat datanya masih dimuat. */
export function Late({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  return visible && children;
}
