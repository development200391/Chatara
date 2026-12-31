import { useInfo } from "@chatara/client-core/react";
import type { Installer, Release } from "@chatara/shared";
import type { ReactNode } from "react";
import { api } from "./api.ts";
import androidAllow from "./install/android-allow.svg";
import androidInstall from "./install/android-install.svg";
import iphoneHome from "./install/iphone-home.svg";
import iphoneShare from "./install/iphone-share.svg";
import { Page } from "./Page.tsx";

/** Tempat mengunduh Chatara untuk semua perangkat, beserta cara memasangnya. */
export function DownloadPage() {
  const info = useInfo(api, true);
  const release = info?.release;

  return (
    <Page>
      <h1>Unduh Chatara</h1>
      <nav aria-label="Pilih perangkat">
        <a className="link" href="#android">
          Android
        </a>{" "}
        <a className="link" href="#iphone">
          iPhone
        </a>{" "}
        <a className="link" href="#komputer">
          Komputer
        </a>
      </nav>
      {release && <p>Versi terbaru: {release.version}</p>}

      <section id="android">
        <h2>Android</h2>
        <Download release={release} installer="android">
          Unduh APK
        </Download>
        <ol className="steps">
          <li>Setelah selesai diunduh, ketuk berkasnya di notifikasi atau di aplikasi File.</li>
          <li>
            Kalau HP-mu menolak memasang dari sumber ini, ketuk <strong>Setelan</strong>, lalu
            nyalakan <strong>Izinkan dari sumber ini</strong>. Di HP lama, tekan kembali sesudahnya.
            <Picture src={androidAllow} />
          </li>
          <li>
            Ketuk <strong>Instal</strong>. Kalau Play Protect bertanya, pilih tetap memasang.
            <Picture src={androidInstall} />
          </li>
        </ol>
        <p className="help">
          Izin tadi boleh dimatikan lagi. Versi baru diberitahukan di atas daftar chat, dan dipasang
          dengan cara yang sama tanpa menghapus chatmu.
        </p>
      </section>

      <section id="iphone">
        <h2>iPhone</h2>
        <a className="button" href="/">
          Buka Chatara
        </a>
        <ol className="steps">
          <li>
            Buka halaman ini dengan <strong>Safari</strong>, lalu ketuk Buka Chatara.
          </li>
          <li>
            Ketuk tombol <strong>Bagikan</strong>, yaitu kotak dengan panah ke atas. Di iOS terbaru
            letaknya di dalam tombol titik tiga.
            <Picture src={iphoneShare} />
          </li>
          <li>
            Pilih <strong>Tambah ke Layar Utama</strong>, lalu <strong>Tambah</strong>.
            <Picture src={iphoneHome} />
          </li>
          <li>Buka Chatara dari layar utama, masuk, lalu nyalakan notifikasinya.</li>
        </ol>
      </section>

      <section id="komputer">
        <h2>Windows</h2>
        <Download release={release} installer="windows">
          Unduh untuk Windows
        </Download>
        <ol className="steps">
          <li>Buka berkas yang sudah diunduh.</li>
          <li>
            Kalau muncul "Windows melindungi PC Anda", klik <strong>Info selengkapnya</strong>, lalu{" "}
            <strong>Tetap jalankan</strong>. Peringatan ini muncul karena Chatara belum punya tanda
            tangan digital berbayar.
          </li>
        </ol>

        <h2>Mac</h2>
        <Download release={release} installer="mac-arm64">
          Unduh untuk Mac Apple Silicon
        </Download>
        <Download release={release} installer="mac-x64">
          Unduh untuk Mac Intel
        </Download>
        <ol className="steps">
          <li>
            Jenis Mac-mu tertulis di menu Apple, <strong>Tentang Mac Ini</strong>. Kalau namanya
            diawali M, contohnya M2, pilih Apple Silicon.
          </li>
          <li>Buka berkasnya, lalu seret Chatara ke folder Aplikasi.</li>
          <li>
            Saat pertama dibuka, macOS menolaknya. Buka <strong>Pengaturan Sistem</strong>,{" "}
            <strong>Privasi & Keamanan</strong>, lalu klik <strong>Tetap Buka</strong>.
          </li>
        </ol>

        <h2>Linux</h2>
        <Download release={release} installer="linux">
          Unduh AppImage
        </Download>
        <ol className="steps">
          <li>
            Izinkan berkasnya dijalankan, dari Properti atau dengan <code>chmod +x</code>, lalu
            buka.
          </li>
        </ol>

        <h2>Tanpa memasang</h2>
        <p>
          Chatara juga bisa langsung dipakai <a href="/">di browser</a>.
        </p>
      </section>

      <p className="legal">
        <a href="/privasi">Kebijakan privasi</a> <a href="/syarat">Syarat layanan</a>
      </p>
    </Page>
  );
}

/** Gambar langkahnya. Isinya sudah dijelaskan oleh kalimat di atasnya. */
const Picture = ({ src }: { src: string }) => <img className="step-picture" src={src} alt="" />;

interface DownloadProps {
  /** `undefined` selama belum diketahui. */
  release: Release | null | undefined;
  installer: Installer;
  children: ReactNode;
}

function Download({ release, installer, children }: DownloadProps) {
  const url = release?.downloads[installer];
  if (url) {
    return (
      <a className="button" href={url}>
        {children}
      </a>
    );
  }
  return (
    <p className="help">
      {children}: {release === undefined ? "mencari versi terbaru" : "belum tersedia"}
    </p>
  );
}
