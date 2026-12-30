import type { Device } from "@chatara/shared";
import { useEffect, useRef, useState } from "react";
import { listDevices, removeDevice } from "./api.ts";
import { timeAgo } from "./timeAgo.ts";
import { useSubmit } from "./useSubmit.ts";

export function DevicesPage({ onBack }: { onBack: () => void }) {
  const [devices, setDevices] = useState<Device[]>();
  const { busy, error, submit } = useSubmit();
  const heading = useRef<HTMLHeadingElement>(null);

  const load = async () => setDevices(await listDevices());

  // biome-ignore lint/correctness/useExhaustiveDependencies: cukup dimuat sekali saat dibuka
  useEffect(() => {
    submit(load);
  }, []);

  function remove(device: Device) {
    if (!confirm(`Keluarkan ${device.name}? Perangkat itu harus login lagi.`)) return;
    submit(async () => {
      await removeDevice(device.id);
      await load();
      // Tombol yang tadi ditekan sudah hilang, jadi fokusnya dipindah ke judul.
      heading.current?.focus();
    });
  }

  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        Perangkat yang masuk
      </h1>
      {error && (
        <p className="hint is-error" role="alert">
          {error}
        </p>
      )}
      {devices ? (
        <ul className="devices">
          {devices.map((device) => (
            <li key={device.id}>
              <span>
                <strong>{device.name}</strong>
                <small>
                  {device.current ? "Perangkat ini" : `Aktif ${timeAgo(device.lastSeenAt)}`}
                </small>
              </span>
              {!device.current && (
                <button
                  type="button"
                  className="link"
                  aria-label={`Keluarkan ${device.name}`}
                  onClick={() => remove(device)}
                  disabled={busy}
                >
                  Keluarkan
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        error && (
          <button type="button" className="button" onClick={() => submit(load)}>
            Coba lagi
          </button>
        )
      )}
      <button type="button" className="button button-quiet" onClick={onBack}>
        Kembali
      </button>
    </>
  );
}
