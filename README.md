<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/chatara-logo-dark.svg">
    <img src="assets/logo/chatara-logo-light.svg" alt="Chatara" width="420">
  </picture>
</p>

<p align="center">Aplikasi chat untuk Android, iOS, web, dan desktop. Satu akun, semua perangkat sinkron.</p>

> **Status: Tahap 0, persiapan.** Nama, logo, dan rancangan sudah ada. Kode belum dibuat, jadi perintah di bagian [Menjalankan projek](#menjalankan-projek) baru bisa dipakai setelah Tahap 0 selesai.

## Daftar isi

1. [Tentang Chatara](#tentang-chatara)
2. [Fitur](#fitur)
3. [Teknologi](#teknologi)
4. [Arsitektur](#arsitektur)
5. [Struktur folder](#struktur-folder)
6. [Rancangan database](#rancangan-database)
7. [API dan event real-time](#api-dan-event-real-time)
8. [Keamanan dan privasi](#keamanan-dan-privasi)
9. [Menjalankan projek](#menjalankan-projek)
10. [Tahap pengerjaan](#tahap-pengerjaan)
11. [Pengujian](#pengujian)
12. [Aturan kerja](#aturan-kerja)
13. [Keputusan yang masih terbuka](#keputusan-yang-masih-terbuka)
14. [Logo dan warna](#logo-dan-warna)

## Tentang Chatara

Nama Chatara berasal dari **chat** + **antara**: obrolan antara kita.

Tujuan projek ini adalah aplikasi chat yang:

- **Cepat terasa.** Pesan langsung muncul di layar saat dikirim, tanpa menunggu server.
- **Tahan sinyal jelek.** Pesan yang ditulis saat offline terkirim sendiri begitu internet kembali.
- **Sama di semua perangkat.** Riwayat, status terbaca, dan grup selalu sinkron antara HP, web, dan desktop.

## Fitur

| Fitur | Tahap |
|---|---|
| Login dengan nomor HP dan kode OTP | 1 |
| Profil: nama, foto, info singkat | 1 |
| Chat 1-on-1 real-time | 1 |
| Pesan tetap jalan saat offline, terkirim otomatis | 1 |
| Aplikasi Android dan iOS | 2 |
| Notifikasi pesan masuk | 2 |
| Login web lewat scan QR dari HP | 2 |
| Grup dengan admin dan anggota | 3 |
| Kirim foto, video, file, dan pesan suara | 3 |
| Centang terkirim, sampai, dan dibaca | 3 |
| Sedang mengetik, online, terakhir dilihat | 3 |
| Balas, edit, dan hapus pesan | 3 |
| Blokir dan laporkan pengguna | 3 |
| Aplikasi Windows, macOS, dan Linux | 4 |
| Telepon dan video call 1-on-1 | 5 |
| Enkripsi end-to-end | 6 |
| Hapus akun dari dalam aplikasi | 7 |

**Belum direncanakan:** status/story, stiker, pembayaran, bot, channel, dan panggilan grup. Fitur ini baru dibahas setelah rilis pertama stabil.

## Teknologi

Semua bagian ditulis dengan **TypeScript**, supaya tipe data dan logika bisa dipakai bersama.

| Bagian | Teknologi | Alasan |
|---|---|---|
| Mobile | React Native + Expo | Satu kode untuk Android dan iOS |
| Web | React + Vite | Ringan, dan hasilnya dipakai ulang oleh desktop |
| Desktop | Electron | Membungkus versi web, WebRTC-nya konsisten di semua OS |
| Server | Node.js + Fastify | Cepat dan sederhana untuk REST API |
| Real-time | Socket.IO (di atas WebSocket) | Sambung ulang otomatis, bisa dipakai banyak server |
| Database | PostgreSQL + Prisma | Data relasional yang rapi, migrasi mudah |
| Data sementara | Redis | Status online, kode OTP, pembatas permintaan |
| Data di HP | SQLite (`expo-sqlite`) | Riwayat chat bisa dibuka tanpa internet |
| Data di web/desktop | IndexedDB (Dexie) | Sama seperti di atas, untuk browser |
| File | Penyimpanan yang kompatibel S3 | File besar tidak lewat server aplikasi |
| Notifikasi | FCM (Android), APNs (iOS) | Jalur resmi tiap platform |
| Panggilan | WebRTC + server TURN (coturn) | Suara dan video langsung antarperangkat |
| Validasi | Zod | Satu skema untuk server dan aplikasi |
| Monorepo | pnpm + Turborepo | Semua aplikasi dalam satu repo |

<details>
<summary>Versi terbaru saat README ini ditulis (30 Desember 2026)</summary>

| Paket | Versi |
|---|---|
| TypeScript | 7.1 |
| Expo SDK | 58 |
| React | 19.3 |
| Vite | 8.4 |
| Electron | 45.8 |
| Fastify | 5.12 |
| Socket.IO | 4.8 |
| Prisma | 8.0 |
| Zod | 4.6 |
| Vitest | 5.1 |

Versi React Native dan React di aplikasi mobile mengikuti yang ditentukan Expo SDK. Jangan dinaikkan manual, pakai `npx expo install`.

</details>

## Arsitektur

```mermaid
flowchart LR
  subgraph Aplikasi
    M["Mobile<br/>React Native"]
    W["Web<br/>React"]
    D["Desktop<br/>Electron"]
  end
  S["Server<br/>Fastify + Socket.IO"]
  P[("PostgreSQL")]
  R[("Redis")]
  F[("Penyimpanan file")]
  N["FCM / APNs"]

  M <--> S
  W <--> S
  D <--> S
  S --> P
  S --> R
  S --> N
  N -.notifikasi.-> M
  M & W & D <-->|unggah dan unduh langsung| F
```

### Alur kirim pesan

```mermaid
sequenceDiagram
  participant A as HP Andi
  participant S as Server
  participant B as HP Budi

  A->>A: Simpan ke data lokal, status "menunggu"
  A->>S: message:send (id dibuat di HP)
  S->>S: Cek anggota, beri nomor urut, simpan
  S-->>A: Diterima, nomor urut 42 (centang satu)
  alt Budi terhubung
    S->>B: message:new
  else Budi tidak terhubung
    S->>B: Notifikasi, lalu aplikasi mengambil pesan
  end
  B->>S: receipt:delivered sampai 42
  S-->>A: Sampai (centang dua)
  B->>S: receipt:read sampai 42
  S-->>A: Dibaca (centang berwarna)
```

### Lima aturan yang tidak boleh dilanggar

Bagian tersulit dari aplikasi chat adalah sinkronisasi. Aturan ini mencegah pesan dobel, hilang, atau tertukar urutannya.

1. **ID pesan dibuat di perangkat pengirim (UUIDv7).** Kalau pesan yang sama terkirim dua kali karena sinyal putus, server mengenali ID-nya dan tidak menyimpannya lagi.
2. **Urutan ditentukan server, bukan jam HP.** Setiap percakapan punya nomor urut (`seq`) yang naik satu per satu. Jam di HP bisa salah.
3. **Data lokal adalah sumber tampilan.** Layar selalu membaca SQLite atau IndexedDB. Jaringan hanya memperbarui data lokal itu.
4. **Sinkron pakai nomor terakhir.** Saat tersambung lagi, aplikasi meminta semua pesan setelah `seq` terakhir yang dimilikinya.
5. **Edit dan hapus juga pesan.** Keduanya disimpan sebagai pesan baru yang menunjuk pesan lama, jadi ikut tersinkron lewat aturan nomor 4.

## Struktur folder

Yang sudah ada sekarang hanya `assets/` dan `README.md`. Sisanya dibuat di Tahap 0.

```text
Chatara/
├── apps/
│   ├── mobile/          Aplikasi Android dan iOS (Expo)
│   ├── web/             Aplikasi web (React + Vite)
│   ├── desktop/         Pembungkus Electron untuk versi web
│   └── server/          REST API, Socket.IO, notifikasi
├── packages/
│   ├── shared/          Tipe data, skema Zod, nama event
│   ├── client-core/     Antrean kirim, sinkronisasi, koneksi socket
│   └── config/          Pengaturan TypeScript dan lint bersama
├── infra/
│   └── docker-compose.yml   PostgreSQL dan Redis untuk komputer lokal
├── assets/
│   └── logo/            Logo dan ikon aplikasi
├── docs/                Catatan keputusan dan panduan tambahan
├── .env.example
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
└── README.md
```

`packages/client-core` adalah bagian terpenting. Logika kirim dan sinkron ditulis sekali di sini, lalu dipakai mobile, web, dan desktop. Yang berbeda per platform hanya penyimpanan lokalnya.

## Rancangan database

**users**: akun pengguna

| Kolom | Keterangan |
|---|---|
| `id` | UUIDv7 |
| `phone` | Nomor HP format internasional, contoh `+62812...`, unik |
| `name`, `about`, `avatar_key` | Profil |
| `created_at`, `deleted_at` | Waktu dibuat dan dihapus |

**devices**: satu baris untuk setiap perangkat yang login

| Kolom | Keterangan |
|---|---|
| `id`, `user_id` | Pemilik perangkat |
| `platform`, `name` | Contoh: `android`, "Samsung A55" |
| `refresh_token_hash` | Hanya hash, token aslinya tidak disimpan |
| `push_token` | Alamat notifikasi FCM atau APNs |
| `last_seen_at`, `revoked_at` | Terakhir aktif, dan kapan dikeluarkan |

**conversations**: chat 1-on-1 atau grup

| Kolom | Keterangan |
|---|---|
| `id`, `type` | `direct` atau `group` |
| `title`, `avatar_key` | Hanya untuk grup |
| `direct_key` | Gabungan dua ID pengguna yang diurutkan, unik. Mencegah dua chat untuk pasangan yang sama |
| `last_seq` | Nomor urut pesan terakhir |

**conversation_members**: siapa ikut percakapan mana

| Kolom | Keterangan |
|---|---|
| `conversation_id`, `user_id` | Kunci utama gabungan |
| `role` | `member` atau `admin` |
| `joined_seq`, `left_seq` | Batas pesan yang boleh dilihat anggota |
| `last_delivered_seq`, `last_read_seq` | Dasar centang dua dan centang terbaca |
| `muted_until` | Bisukan notifikasi |

**messages**: isi percakapan

| Kolom | Keterangan |
|---|---|
| `id` | UUIDv7 dari perangkat pengirim |
| `conversation_id`, `seq` | Unik bersama, menentukan urutan |
| `sender_id`, `sender_device_id` | Pengirim |
| `kind` | `text`, `image`, `video`, `file`, `voice`, `edit`, `delete`, `system` |
| `target_id` | Pesan yang dibalas, diedit, atau dihapus |
| `enc` | Versi enkripsi. `0` berarti belum terenkripsi end-to-end |
| `payload` | Isi pesan. Server menyimpan apa adanya dan tidak membaca isinya |
| `created_at` | Waktu diterima server |

**attachments**: file di dalam pesan (`message_id`, `storage_key`, `mime`, `size`, `width`, `height`, `duration`, `thumb_key`)

**blocks** dan **reports**: pengguna yang diblokir dan laporan pelanggaran

**calls**: riwayat panggilan (`conversation_id`, `caller_id`, `kind`, `status`, `started_at`, `ended_at`)

Kode OTP dan status online tidak masuk PostgreSQL. Keduanya disimpan di Redis dan hilang otomatis setelah waktunya habis.

## API dan event real-time

### REST

| Metode | Alamat | Fungsi |
|---|---|---|
| POST | `/v1/auth/otp` | Minta kode OTP |
| POST | `/v1/auth/verify` | Tukar kode OTP dengan token |
| POST | `/v1/auth/refresh` | Perbarui token |
| POST | `/v1/auth/logout` | Keluar dari perangkat ini |
| GET, PATCH | `/v1/me` | Lihat dan ubah profil |
| DELETE | `/v1/me` | Hapus akun |
| GET | `/v1/devices` | Daftar perangkat yang login |
| DELETE | `/v1/devices/:id` | Keluarkan perangkat lain |
| POST | `/v1/users/lookup` | Cari pengguna lewat nomor HP |
| GET, POST | `/v1/conversations` | Daftar dan buat percakapan |
| GET | `/v1/conversations/:id/messages?after=42` | Ambil pesan setelah nomor urut tertentu |
| POST, DELETE | `/v1/conversations/:id/members` | Tambah dan keluarkan anggota grup |
| POST | `/v1/uploads` | Minta alamat unggah file sementara |

### Event Socket.IO

| Event | Arah | Isi |
|---|---|---|
| `message:send` | Aplikasi ke server | Pesan baru, dibalas dengan `seq` |
| `message:new` | Server ke aplikasi | Pesan masuk, juga ke perangkat lain milik pengirim |
| `receipt:delivered` | Dua arah | Pesan sudah sampai hingga `seq` tertentu |
| `receipt:read` | Dua arah | Pesan sudah dibaca hingga `seq` tertentu |
| `typing` | Dua arah | Sedang mengetik, tidak disimpan |
| `presence` | Server ke aplikasi | Online atau terakhir dilihat |
| `conversation:updated` | Server ke aplikasi | Judul, foto, atau anggota berubah |
| `call:offer`, `call:answer`, `call:ice`, `call:end` | Dua arah | Sinyal untuk memulai dan mengakhiri panggilan |

Semua bentuk data didefinisikan di `packages/shared` dengan Zod. Server menolak data yang tidak cocok dengan skemanya.

## Keamanan dan privasi

- **OTP:** berlaku 5 menit, maksimal 5 kali salah, dan permintaannya dibatasi per nomor dan per IP.
- **Token:** token akses berlaku 15 menit. Token refresh diganti setiap dipakai dan bisa dicabut per perangkat.
- **Penyimpanan token:** SecureStore di mobile, cookie `httpOnly` di web.
- **Hak akses:** server selalu mengecek keanggotaan percakapan di setiap permintaan dan event.
- **File:** diunggah lewat alamat sementara, dengan batas ukuran dan jenis file yang dicek ulang di server.
- **Notifikasi:** hanya berisi nama pengirim dan "Pesan baru", bukan isi pesannya.
- **Desktop:** `contextIsolation` aktif, `nodeIntegration` mati, dan navigasi ke alamat luar diblokir.
- **Rahasia:** file `.env` tidak pernah masuk Git.

### Tentang enkripsi end-to-end

Sebelum Tahap 6 selesai, pesan hanya terlindungi selama perjalanan (TLS), dan **pengelola server secara teknis masih bisa membacanya**. Jangan mengiklankan Chatara sebagai "terenkripsi end-to-end" sebelum tahap itu selesai dan diuji.

Rancangannya sudah disiapkan dari awal: server memperlakukan `payload` sebagai data tertutup, dan kolom `enc` menandai versi enkripsinya. Konsekuensinya, pencarian pesan dilakukan di perangkat, bukan di server.

Enkripsinya memakai pustaka yang sudah teruji, tidak membuat sendiri. Kandidatnya:

| Pustaka | Lisensi | Catatan |
|---|---|---|
| `@signalapp/libsignal-client` | AGPL-3.0 | Dari Signal. Lisensinya mewajibkan kode Chatara ikut dibuka saat didistribusikan. Paket npm-nya modul native Node, jadi tidak langsung jalan di browser |
| `@matrix-org/matrix-sdk-crypto-wasm` | Apache-2.0 | Dari Matrix, jalan di browser. Dirancang untuk protokol Matrix, jadi perlu penyesuaian |

## Menjalankan projek

> Berlaku setelah Tahap 0 selesai.

### Yang perlu dipasang

- Node.js versi LTS terbaru
- pnpm
- Docker Desktop, untuk PostgreSQL dan Redis
- Git
- Android Studio, untuk emulator Android
- Mac dengan Xcode, hanya kalau mau build iOS secara lokal. Dari Windows, build iOS bisa lewat EAS Build milik Expo

### Langkah

```bash
# 1. Pasang semua paket
pnpm install

# 2. Buat file pengaturan, lalu isi nilainya
copy .env.example .env        # Windows
cp .env.example .env          # macOS / Linux

# 3. Nyalakan PostgreSQL dan Redis
docker compose -f infra/docker-compose.yml up -d

# 4. Siapkan tabel database
pnpm db:migrate

# 5. Jalankan server dan web
pnpm dev
```

| Perintah | Fungsi |
|---|---|
| `pnpm dev` | Server dan web sekaligus |
| `pnpm dev:mobile` | Aplikasi mobile |
| `pnpm dev:desktop` | Aplikasi desktop |
| `pnpm test` | Semua tes |
| `pnpm lint` | Cek gaya kode |
| `pnpm build` | Build semua aplikasi |

Saat pengembangan, kode OTP dicetak di terminal server. Tidak perlu berlangganan layanan SMS dulu.

### Variabel di `.env`

| Nama | Keterangan |
|---|---|
| `DATABASE_URL` | Alamat PostgreSQL |
| `REDIS_URL` | Alamat Redis |
| `JWT_SECRET` | Teks acak panjang untuk menandatangani token |
| `OTP_PROVIDER` | `console` saat pengembangan, nama layanan SMS saat produksi |
| `STORAGE_DRIVER` | `local` (folder di komputer) atau `s3` |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Hanya kalau memakai `s3` |
| `FCM_CREDENTIALS`, `APNS_KEY` | Kunci notifikasi, mulai Tahap 2 |
| `TURN_URL`, `TURN_SECRET` | Server TURN, mulai Tahap 5 |

## Tahap pengerjaan

Dikerjakan berurutan. Satu tahap dianggap selesai kalau syarat **Selesai kalau** terpenuhi, bukan hanya kalau kodenya sudah ada.

| Tahap | Isi | Status |
|---|---|---|
| 0 | Persiapan | Sedang dikerjakan |
| 1 | Login dan chat 1-on-1 di web | Belum |
| 2 | Aplikasi mobile dan notifikasi | Belum |
| 3 | Grup, media, dan status pesan | Belum |
| 4 | Aplikasi desktop | Belum |
| 5 | Telepon dan video call | Belum |
| 6 | Enkripsi end-to-end | Belum |
| 7 | Rilis | Belum |

### Tahap 0: Persiapan

- [x] Tentukan nama
- [x] Buat logo dan ikon aplikasi
- [x] Tulis README dan rancangan
- [ ] Cek nama Chatara di DJKI, Google Play, App Store, dan domain
- [ ] `git init`, buat `.gitignore`, dan repo di GitHub
- [ ] Siapkan monorepo pnpm + Turborepo
- [ ] Buat `apps/server` dengan satu alamat `/health`
- [ ] Buat `apps/web` kosong yang memanggil `/health`
- [ ] Buat `packages/shared` dan pastikan dipakai server dan web
- [ ] Docker Compose untuk PostgreSQL dan Redis
- [ ] Tes dan lint otomatis di GitHub Actions

**Selesai kalau:** orang baru bisa mengikuti bagian [Langkah](#langkah) dari nol sampai web tampil dan terhubung ke server.

### Tahap 1: Login dan chat 1-on-1 di web

**Login dan profil**
- [ ] Tabel `users` dan `devices`
- [ ] Minta dan verifikasi OTP, lengkap dengan pembatas percobaan
- [ ] Token akses dan token refresh
- [ ] Halaman login dan isi profil
- [ ] Daftar perangkat dan tombol keluarkan perangkat

**Chat**
- [ ] Tabel `conversations`, `conversation_members`, `messages`
- [ ] Cari pengguna lewat nomor HP dan mulai chat
- [ ] `message:send` dan `message:new` lewat Socket.IO
- [ ] Nomor urut `seq` dibuat dalam satu transaksi database
- [ ] `packages/client-core`: antrean kirim, kirim ulang, dan sinkron
- [ ] Simpan riwayat di IndexedDB
- [ ] Daftar chat, layar chat, dan muat pesan lama saat digulir ke atas

**Keputusan**
- [ ] Putuskan pustaka enkripsi end-to-end (lihat [Keputusan yang masih terbuka](#keputusan-yang-masih-terbuka))

**Selesai kalau:** dua akun di dua browser bisa saling chat. Matikan internet, tulis 10 pesan, nyalakan lagi: kesepuluhnya terkirim, urut, dan tidak ada yang dobel.

### Tahap 2: Aplikasi mobile dan notifikasi

- [ ] Buat `apps/mobile` dengan Expo dan development build (bukan Expo Go)
- [ ] Pakai ulang `packages/client-core` dengan penyimpanan SQLite
- [ ] Layar login, daftar chat, chat, dan profil
- [ ] Izin kontak, dan cari teman dari kontak
- [ ] Notifikasi FCM dan APNs
- [ ] Ketuk notifikasi langsung membuka chat yang benar
- [ ] Login web lewat scan QR dari HP
- [ ] Pasang ikon dan splash dari `assets/logo/png`

**Selesai kalau:** notifikasi masuk saat aplikasi ditutup di HP Android dan iPhone sungguhan, dan chat yang sama terlihat identik di HP dan web.

### Tahap 3: Grup, media, dan status pesan

**Grup**
- [ ] Buat grup, ubah judul dan foto
- [ ] Tambah dan keluarkan anggota, atur admin
- [ ] Anggota baru tidak bisa melihat pesan sebelum bergabung

**Media**
- [ ] Unggah langsung ke penyimpanan file, dengan persentase
- [ ] Kompres foto dan buat gambar kecil sebelum dikirim
- [ ] Kirim video, file, dan pesan suara

**Status dan interaksi**
- [ ] Centang satu, dua, dan terbaca, termasuk untuk grup
- [ ] Sedang mengetik, online, dan terakhir dilihat, dengan opsi menyembunyikan
- [ ] Balas, edit, dan hapus pesan
- [ ] Blokir dan laporkan pengguna

**Selesai kalau:** grup 50 anggota berjalan lancar, foto terkirim di jaringan lambat, dan pengguna yang diblokir benar-benar tidak bisa mengirim pesan.

### Tahap 4: Aplikasi desktop

- [ ] Buat `apps/desktop` yang memuat hasil build `apps/web`
- [ ] Notifikasi sistem dan jumlah pesan belum dibaca di ikon
- [ ] Ikon di tray, dan tetap berjalan saat jendela ditutup
- [ ] Seret file ke jendela untuk mengirim
- [ ] Update otomatis
- [ ] Installer Windows, macOS, dan Linux. Build macOS perlu Mac atau runner macOS di GitHub Actions

**Selesai kalau:** installer bisa dipasang di komputer bersih, notifikasi muncul, dan versi lama bisa memperbarui dirinya sendiri.

### Tahap 5: Telepon dan video call

- [ ] Sinyal panggilan lewat Socket.IO
- [ ] Server TURN (coturn), supaya panggilan tetap tersambung di jaringan kantor dan seluler
- [ ] Telepon suara 1-on-1
- [ ] Video call 1-on-1, ganti kamera, matikan mikrofon
- [ ] Layar panggilan masuk seperti telepon biasa (CallKit di iOS, notifikasi layar penuh di Android)
- [ ] Riwayat panggilan

**Selesai kalau:** panggilan tersambung antara WiFi dan data seluler, dan HP berdering walau aplikasinya ditutup.

### Tahap 6: Enkripsi end-to-end

- [ ] Percobaan kecil pustaka pilihan di mobile, web, dan desktop
- [ ] Kunci per perangkat, disimpan aman di perangkat
- [ ] Enkripsi chat 1-on-1, lalu grup
- [ ] Enkripsi file sebelum diunggah
- [ ] Layar verifikasi kode keamanan antara dua pengguna
- [ ] Cadangan riwayat yang juga terenkripsi
- [ ] Minta tinjauan dari orang yang paham kriptografi

**Selesai kalau:** isi `payload` di database tidak bisa dibaca pengelola server, dan perangkat baru tetap bisa bergabung dengan aman.

### Tahap 7: Rilis

- [ ] Server produksi dengan HTTPS, cadangan database otomatis, dan pemantauan error
- [ ] Layanan SMS untuk OTP sungguhan
- [ ] Uji beban
- [ ] Hapus akun dari dalam aplikasi
- [ ] Kebijakan privasi dan syarat layanan, disesuaikan dengan UU Pelindungan Data Pribadi
- [ ] Akun developer Google Play dan Apple
- [ ] Tanda tangan digital untuk installer desktop
- [ ] Uji coba tertutup, perbaiki masalahnya, lalu rilis

**Selesai kalau:** aplikasi bisa diunduh publik, dan pemulihan database dari cadangan sudah pernah dicoba dan berhasil.

## Pengujian

| Jenis | Alat | Yang diuji |
|---|---|---|
| Unit | Vitest | Logika di `shared` dan `client-core` |
| Integrasi | Vitest + PostgreSQL di Docker | API, hak akses, dan nomor urut |
| End-to-end web | Playwright | Dua browser saling chat |
| End-to-end mobile | Maestro | Login, kirim pesan, buka notifikasi |

Skenario yang wajib selalu lolos:

1. Pesan yang sama dikirim dua kali hanya tersimpan sekali.
2. Dua orang mengirim bersamaan, urutannya sama di semua perangkat.
3. Internet putus di tengah pengiriman, pesan tetap sampai.
4. Orang yang bukan anggota tidak bisa membaca atau mengirim ke percakapan.
5. Perangkat yang dikeluarkan langsung kehilangan akses.

## Aturan kerja

- Cabang `main` harus selalu bisa dijalankan.
- Satu fitur satu cabang, contoh `fitur/login-otp` atau `perbaikan/pesan-dobel`.
- Pesan commit singkat dan jelas, contoh `server: tambah batas percobaan OTP`.
- Perubahan database selalu lewat migrasi Prisma, tidak pernah diubah manual.
- Setiap selesai mengerjakan sesuatu, centang daftarnya di [Tahap pengerjaan](#tahap-pengerjaan).
- Keputusan besar dicatat singkat di `docs/`: apa yang dipilih dan alasannya.

## Keputusan yang masih terbuka

| Pertanyaan | Harus diputuskan | Pilihan sementara |
|---|---|---|
| Nama Chatara aman secara merek? | Sebelum rilis, idealnya di Tahap 0 | Baru dicek lewat pencarian web, belum di DJKI |
| Kode dibuka (open source) atau tertutup? | Akhir Tahap 1 | Tertutup |
| Pustaka enkripsi end-to-end | Akhir Tahap 1 | Tergantung jawaban di atas |
| ID aplikasi, contoh `id.chatara.app` | Sebelum unggah pertama ke toko aplikasi | Belum, karena tidak bisa diganti setelah terbit |
| Layanan SMS untuk OTP | Tahap 7 | `console` |
| Tempat server produksi | Tahap 7 | Belum |

## Logo dan warna

<img src="assets/logo/chatara-icon.svg" alt="Ikon Chatara" width="96">

Balon chat besar membentuk huruf **C**, dan balon kecil mengisi celahnya: dua orang, dengan obrolan di antaranya.

| Warna | Hex | Pemakaian |
|---|---|---|
| Manggis | `#5A1846` | Warna utama, latar ikon, tombol |
| Kunyit | `#FFB52E` | Aksen, jumlah pesan belum dibaca |
| Malam | `#1F0A1A` | Latar mode gelap, teks |
| Putih | `#FFFFFF` | Latar mode terang, teks di atas Manggis |

Teks di atas Kunyit memakai warna Malam, bukan putih, supaya mudah dibaca. Tulisan di logo memakai huruf **Plus Jakarta Sans** (lisensi OFL, gratis untuk komersial), dan huruf ini juga dipakai di aplikasi.

| File di `assets/logo/` | Untuk |
|---|---|
| `chatara-logo-light.svg`, `chatara-logo-dark.svg` | Logo lengkap di latar terang dan gelap |
| `chatara-mark.svg`, `chatara-mark-dark.svg`, `chatara-mark-mono.svg` | Simbol saja |
| `chatara-icon.svg`, `chatara-icon-square.svg` | Ikon aplikasi, sudut bulat dan kotak |
| `favicon.ico` | Tab browser |
| `chatara-desktop.ico` | Aplikasi Windows |
| `png/icon-1024.png` | iOS dan Expo |
| `png/icon-play-store-512.png` | Halaman Google Play |
| `png/android-foreground-1024.png`, `png/android-monochrome-1024.png` | Ikon adaptif Android, dengan warna latar `#5A1846` |
| `png/icon-web-192.png`, `png/icon-rounded-512.png` | Aplikasi web |
| `png/splash-1024.png` | Layar pembuka |

## Lisensi

Belum ditentukan. Selama belum ada file `LICENSE`, semua hak ada pada pemilik projek.
