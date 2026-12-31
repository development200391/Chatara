import { ShownError } from "@chatara/client-core";

const failures = {
  mikrofon: "Mikrofonnya tidak bisa dipakai. Cek apakah sudah tersambung.",
  kamera: "Kameranya tidak bisa dipakai. Cek apakah sedang dipakai aplikasi lain.",
};

/** Meminta izinnya kalau belum. Kegagalannya bisa langsung ditampilkan. */
export const openDevice = (name: keyof typeof failures, constraints: MediaStreamConstraints) =>
  navigator.mediaDevices.getUserMedia(constraints).catch((error) => {
    throw new ShownError(
      error instanceof DOMException && error.name === "NotAllowedError"
        ? `Izin ${name} ditolak. Izinkan dulu lewat pengaturan situs di browser kamu.`
        : failures[name],
    );
  });
