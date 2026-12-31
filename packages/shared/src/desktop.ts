/** Yang disediakan aplikasi desktop untuk halamannya, di `window.desktop`. */
export interface DesktopBridge {
  /** Untuk Socket.IO. Permintaan biasa diteruskan sendiri oleh aplikasinya. */
  serverUrl: string;
  readToken(): Promise<string | null>;
  /** `null` berarti dihapus. */
  writeToken(token: string | null): Promise<void>;
  /** Kunci yang menyegel semua kunci enkripsi di komputer ini. */
  readDeviceKey(): Promise<string | null>;
  /** `null` berarti dihapus. */
  writeDeviceKey(key: string | null): Promise<void>;
  /** Jumlah pesan yang belum dibaca, untuk ditampilkan di ikon. */
  setUnread(count: number): void;
  /** Memunculkan jendelanya, juga kalau sedang ditutup ke tray. */
  show(): void;
  /** Selesai begitu versi baru sudah diunduh dan siap dipasang. */
  whenUpdateReady(): Promise<void>;
  /** Memasang versi baru, lalu membuka aplikasinya lagi. */
  restart(): void;
}
