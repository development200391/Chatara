import { useEffect, useState } from "react";
import { pushInvite } from "../storage.ts";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { usePush } from "./PushProvider.tsx";

/** Ajakan menyalakan notifikasi, sampai dinyalakan atau ditutup. */
export function PushBanner() {
  const { status, busy, error, enable } = usePush();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    pushInvite.isClosed().then(
      (closed) => setVisible(!closed),
      () => {},
    );
  }, []);

  if (!visible || status !== "off") return null;

  function close() {
    setVisible(false);
    pushInvite.close().catch(() => {});
  }

  return (
    <Banner text="Nyalakan notifikasi supaya tahu saat ada pesan baru." error={error}>
      <Button kind="link" title="Nyalakan" onPress={enable} disabled={busy} />
      <Button kind="link" title="Nanti" onPress={close} />
    </Banner>
  );
}
