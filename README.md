<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/chatara-logo-dark.svg">
    <img src="assets/logo/chatara-logo-light.svg" alt="Chatara" width="420">
  </picture>
</p>

<p align="center">Aplikasi chat untuk Android, web, dan desktop. Di iPhone dipakai lewat web. Satu akun, semua perangkat sinkron.</p>

> **Status: Tahap 6 selesai, menunggu tinjauan kriptografi.** Login, chat 1-on-1, grup, foto profil, telepon dan video call, serta kirim foto, video, file, dan pesan suara sudah jalan di web, Android, dan desktop, termasuk saat offline, dengan notifikasi, centang dibaca, status online, balas, edit, dan hapus pesan, serta blokir dan laporkan pengguna. Pesan, file, dan sinyal telepon dikunci di perangkat, lihat [batasnya](#tentang-enkripsi-end-to-end). Android baru dicoba di emulator, dan versi web belum dicoba di iPhone. Desktop dicoba lengkap di Windows, sedangkan di macOS dan Linux baru sampai terpasang dan terbuka.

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
| Profil: nama dan info singkat | 1 |
| Chat 1-on-1 real-time | 1 |
| Pesan tetap jalan saat offline, terkirim otomatis | 1 |
| Aplikasi Android | 2 |
| Versi web bisa dipasang di layar utama iPhone | 2 |
| Notifikasi pesan masuk | 2 |
| Login web lewat scan QR dari HP | 2 |
| Grup dengan admin dan anggota | 3 |
| Kirim foto, video, file, dan pesan suara | 3 |
| Foto profil | 3 |
| Centang terkirim, sampai, dan dibaca | 3 |
| Sedang mengetik, online, terakhir dilihat | 3 |
| Balas, edit, dan hapus pesan | 3 |
| Blokir dan laporkan pengguna | 3 |
| Aplikasi Windows, macOS, dan Linux | 4 |
| Telepon dan video call 1-on-1 | 5 |
| Enkripsi end-to-end | 6 |
| Hapus akun dari dalam aplikasi | 7 |
| Hapus akun dari dalam aplikasi | 7 |

**Belum direncanakan:** aplikasi iOS native, publikasi di Google Play dan App Store, status/story, stiker, pembayaran, bot, channel, dan panggilan grup. Semua ini baru dibahas setelah rilis pertama stabil.

## Teknologi

Semua bagian ditulis dengan **TypeScript**, supaya tipe data dan logika bisa dipakai bersama.

| Bagian | Teknologi | Alasan |
|---|---|---|
| Mobile | React Native + Expo | Dipakai untuk Android dulu. Kode yang sama bisa jadi aplikasi iOS kalau nanti dibutuhkan |
| Web | React + Vite | Ringan, dan hasilnya dipakai ulang oleh desktop |
| Desktop | Electron | Membungkus versi web, WebRTC-nya konsisten di semua OS |
| Server | Node.js + Fastify | Cepat dan sederhana untuk REST API |
| Real-time | Socket.IO (di atas WebSocket) | Sambung ulang otomatis, bisa dipakai banyak server |
| Database | PostgreSQL + Drizzle | Data relasional yang rapi, tabel dan query ditulis dengan TypeScript |
| Data sementara | Redis | Status online, kode OTP, pembatas permintaan |
| Data di HP | SQLite (`expo-sqlite`) | Riwayat chat bisa dibuka tanpa internet |
| Data di web/desktop | IndexedDB (Dexie) | Sama seperti di atas, untuk browser |
| File | Penyimpanan yang kompatibel S3 | File besar tidak lewat server aplikasi |
| Notifikasi | FCM (Android), Web Push (web dan iPhone) | Web Push jalan di iPhone tanpa akun developer Apple |
| Panggilan | WebRTC + server TURN (coturn) | Suara dan video langsung antarperangkat |
| Enkripsi | vodozemac (Rust) | Jalan sebagai WebAssembly di web dan desktop, dan kode asli di Android |
| Validasi | Zod | Satu skema untuk server dan aplikasi |
| Monorepo | pnpm + Turborepo | Semua aplikasi dalam satu repo |
| Gaya kode | Biome | Lint dan format dengan satu alat |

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
| Drizzle ORM | 0.45 |
| Biome | 2.6 |
| Zod | 4.6 |
| Vitest | 5.1 |

Versi React Native dan React di aplikasi mobile mengikuti yang ditentukan Expo SDK. Jangan dinaikkan manual, pakai `npx expo install`. Versi React di web harus sama persis dengan di mobile, supaya hanya ada satu React di repo ini.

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
  N["FCM / Web Push"]

  M <--> S
  W <--> S
  D <--> S
  S --> P
  S --> R
  S --> N
  N -.notifikasi.-> M
  N -.notifikasi.-> W
  M & W & D <-->|unggah dan unduh langsung| F
```

Suara dan gambar panggilan mengalir langsung antara dua perangkat, tidak lewat server. Kalau jaringannya tidak mengizinkan, keduanya lewat server TURN.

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
  B->>S: receipt:send, sampai di HP hingga 42
  S-->>A: Sampai (centang dua)
  B->>S: receipt:send, dibaca hingga 42
  S-->>A: Dibaca (centang berwarna)
```

### Lima aturan yang tidak boleh dilanggar

Bagian tersulit dari aplikasi chat adalah sinkronisasi. Aturan ini mencegah pesan dobel, hilang, atau tertukar urutannya.

1. **ID pesan dibuat di perangkat pengirim (UUIDv7).** Kalau pesan yang sama terkirim dua kali karena sinyal putus, server mengenali ID-nya dan tidak menyimpannya lagi.
2. **Urutan ditentukan server, bukan jam HP.** Setiap percakapan punya nomor urut (`seq`) yang naik satu per satu. Jam di HP bisa salah.
3. **Data lokal adalah sumber tampilan.** Layar selalu membaca SQLite atau IndexedDB. Jaringan hanya memperbarui data lokal itu.
4. **Sinkron pakai nomor terakhir.** Saat tersambung lagi, aplikasi meminta semua pesan setelah `seq` terakhir yang dimilikinya.
5. **Edit dan hapus juga pesan.** Keduanya disimpan sebagai pesan baru yang menunjuk pesan lama, jadi ikut tersinkron lewat aturan nomor 4. Isi pesan yang dihapus dikosongkan di server dan di semua perangkat.

## Struktur folder

```text
Chatara/
├── apps/
│   ├── server/          REST API, Socket.IO, dan notifikasi
│   ├── web/             Aplikasi web (React + Vite)
│   ├── mobile/          Aplikasi Android (Expo)
│   └── desktop/         Aplikasi Windows, macOS, dan Linux (Electron), isinya versi web
├── packages/
│   ├── shared/          Tipe data dan skema Zod yang dipakai semua aplikasi
│   ├── client-core/     Login, antrean kirim, sinkronisasi, koneksi socket
│   └── crypto/          Pustaka enkripsi dalam Rust, dan penghubungnya ke TypeScript
├── infra/
│   ├── docker-compose.yml   PostgreSQL, Redis, dan TURN untuk komputer lokal
│   └── production/          Server produksi: web, API, database, cadangan, dan TURN
├── assets/logo/         Logo dan ikon aplikasi
├── docs/
│   ├── keputusan.md     Catatan keputusan teknis dan alasannya
│   ├── enkripsi.md      Rancangan enkripsi end-to-end
│   ├── produksi.md      Menjalankan server produksi, cadangan, dan pemulihannya
│   └── rilis.md         Merilis versi baru
├── .github/workflows/   Tes otomatis dan pembuatan installer di GitHub Actions
├── .env.example         Contoh pengaturan
├── biome.json           Aturan gaya kode
├── tsconfig.base.json   Pengaturan TypeScript bersama
└── turbo.json           Urutan menjalankan tugas di semua aplikasi
```

`packages/client-core` adalah bagian terpenting. Logika login, kirim, dan sinkron ditulis sekali di sini, lalu dipakai mobile, web, dan desktop. Yang berbeda per platform hanya penyimpanan lokalnya.

## Rancangan database

**users**: akun pengguna

| Kolom | Keterangan |
|---|---|
| `id` | UUIDv7 |
| `phone` | Nomor HP format internasional, contoh `+62812...`, unik. Kosong kalau akunnya sudah dihapus |
| `name`, `about` | Profil |
| `avatar_key` | ID foto profil di tabel `files` |
| `account_key` | Bagian publik dari kunci akun, untuk mengenali perangkat yang memang miliknya |
| `shows_activity` | Status online, terakhir dilihat, dan sedang mengetik boleh dilihat orang lain |
| `created_at`, `deleted_at` | Waktu dibuat dan dihapus. Baris akun yang dihapus tetap ada tanpa data diri, karena pesannya masih milik penerimanya |

**devices**: satu baris untuk setiap perangkat yang login

| Kolom | Keterangan |
|---|---|
| `id`, `user_id` | Pemilik perangkat |
| `platform`, `name` | Contoh: `android`, "Samsung A55" |
| `refresh_token_hash` | Hanya hash, token aslinya tidak disimpan |
| `push_token` | Alamat notifikasi FCM atau langganan Web Push |
| `last_seen_at`, `revoked_at` | Terakhir aktif, dan kapan dikeluarkan |

**device_keys**: bagian publik dari kunci enkripsi setiap perangkat (`device_id`, `account_key`, `identity_key`, `signing_key`, `certificate`, `fallback`). `identity_key` tidak boleh sama di dua perangkat. Bagian rahasianya tidak pernah sampai ke server

**prekeys**: kunci sekali pakai untuk memulai sesi dengan perangkat yang sedang offline (`device_id`, `key`, `signature`). Barisnya dihapus begitu diberikan

**envelopes**: kiriman terkunci antar perangkat yang belum diambil (`device_id`, `sender_device_id`, `type`, `body`)

**key_backups**: kunci percakapan yang dititipkan untuk perangkat berikutnya, terkunci dengan kunci akun pemiliknya (`user_id`, `sender_id`, `group_id`, `first_index`, `body`). Pesan sebelum `first_index` tidak bisa dibuka dengannya

**conversations**: chat 1-on-1 atau grup

| Kolom | Keterangan |
|---|---|
| `id`, `type` | `direct` atau `group` |
| `title`, `avatar_key` | Hanya untuk grup. `avatar_key` adalah ID fotonya di tabel `files` |
| `direct_key` | Gabungan dua ID pengguna yang diurutkan, unik. Mencegah dua chat untuk pasangan yang sama |
| `last_seq` | Nomor urut pesan terakhir |

**conversation_members**: siapa ikut percakapan mana

| Kolom | Keterangan |
|---|---|
| `conversation_id`, `user_id` | Kunci utama gabungan |
| `role` | `member` atau `admin` |
| `joined_seq`, `left_seq` | Batas pesan yang boleh dilihat anggota |
| `former_terms` | Batas yang sama dari masa keanggotaan sebelumnya, untuk yang pernah keluar lalu masuk lagi |
| `left_title` | Judul grup saat anggota keluar. Judul sesudahnya tidak ia ketahui |
| `last_delivered_seq`, `last_read_seq` | Dasar centang dua dan centang terbaca |
| `muted_until` | Bisukan notifikasi |

**messages**: isi percakapan

| Kolom | Keterangan |
|---|---|
| `id` | UUIDv7 dari perangkat pengirim |
| `conversation_id`, `seq` | Unik bersama, menentukan urutan |
| `sender_id`, `sender_device_id` | Pengirim |
| `kind` | `text`, `image`, `video`, `file`, `voice`, `edit`, `delete`, `system`, `call` |
| `target_id` | Pesan yang dibalas, diedit, atau dihapus |
| `enc` | Versi enkripsi. `0` hanya untuk catatan yang ditulis server sendiri, yaitu `system` dan `call` |
| `payload` | Isi pesan, terkunci. Kosong kalau pesannya sudah dihapus |
| `created_at` | Waktu diterima server |

**files**: foto dan file yang diunggah (`id`, `owner_id`, `size`, `message_id`). `size` adalah ukuran setelah dikunci. `message_id` kosong untuk foto profil dan foto grup. Jenis, ukuran gambar, dan gambar kecilnya ada di `payload` pesan, jadi server tidak mengetahuinya

**blocks**: siapa memblokir siapa (`blocker_id`, `blocked_id`)

**reports**: laporan pelanggaran (`reporter_id`, `reported_id`, `reason`). `reason` berisi `spam`, `scam`, `harassment`, atau `other`

**calls**: hanya panggilan yang sedang berjalan (`conversation_id`, `kind`, `caller_id`, `callee_id`, perangkat keduanya, `answered_at`). Setiap orang paling banyak punya satu. Begitu selesai, barisnya dihapus dan riwayatnya menjadi pesan `call` di dalam chat

Kode OTP dan status online tidak masuk PostgreSQL. Keduanya disimpan di Redis dan hilang otomatis setelah waktunya habis.

## API dan event real-time

### REST

| Metode | Alamat | Fungsi |
|---|---|---|
| GET | `/v1/info` | Versi terbaru, alamat unduhannya, dan pengumuman. Tanpa login |
| POST | `/v1/auth/otp` | Minta kode OTP |
| POST | `/v1/auth/verify` | Tukar kode OTP dengan token |
| POST | `/v1/auth/refresh` | Perbarui token |
| POST | `/v1/auth/logout` | Keluar dari perangkat ini |
| POST | `/v1/auth/link` | Minta kode QR untuk masuk lewat HP |
| POST | `/v1/auth/link/claim` | Tukar kode QR yang sudah disetujui dengan token. 204 kalau belum disetujui |
| GET, POST | `/v1/link/:code` | Lihat perangkat yang menampilkan kode QR, dan izinkan masuk. Kunci akunnya ikut dikirim, terkunci untuk perangkat itu |
| GET, PUT | `/v1/keys` | Lihat keadaan kunci di server, dan daftarkan kunci perangkat ini |
| POST | `/v1/keys/prekeys` | Titip kunci sekali pakai |
| GET, POST | `/v1/keys/inbox`, `/v1/keys/inbox/clear` | Ambil kiriman untuk perangkat ini, lalu hapus yang sudah disimpan |
| POST | `/v1/keys/backups`, `/v1/keys/backups/find` | Titip kunci percakapan yang sudah terkunci, dan ambil yang dibutuhkan |
| GET, PATCH | `/v1/me` | Lihat dan ubah profil |
| GET, PATCH | `/v1/me/privacy` | Lihat dan ubah siapa yang boleh melihat status online |
| DELETE | `/v1/me` | Hapus akun, keluar dari semua grup, dan keluarkan semua perangkatnya |
| GET | `/v1/devices` | Daftar perangkat yang login |
| DELETE | `/v1/devices/:id` | Keluarkan perangkat lain |
| GET | `/v1/push` | Notifikasi yang tersedia di server: kunci publik Web Push (atau `null`), dan apakah Android didukung |
| PUT, DELETE | `/v1/push` | Nyalakan dan matikan notifikasi untuk perangkat ini |
| POST | `/v1/users/lookup` | Cari pengguna lewat nomor HP |
| POST | `/v1/contacts/match` | Cari kontak yang memakai Chatara, maksimal 500 nomor |
| GET, POST | `/v1/conversations` | Daftar percakapan, mulai chat, dan buat grup |
| PATCH | `/v1/conversations/:id` | Ubah judul dan foto grup |
| GET | `/v1/conversations/:id/messages?after=42` | Ambil pesan setelah nomor urut tertentu. `before` untuk pesan lama, tanpa keduanya untuk pesan terbaru |
| POST | `/v1/conversations/:id/members` | Tambah anggota grup |
| PATCH, DELETE | `/v1/conversations/:id/members/:userId` | Atur admin, dan keluarkan anggota. Dengan ID sendiri berarti keluar dari grup |
| GET | `/v1/conversations/:id/devices` | Perangkat semua anggota, beserta kunci publiknya dan versi daftarnya |
| POST | `/v1/conversations/:id/prekeys` | Minta satu kunci sekali pakai untuk setiap perangkat |
| POST | `/v1/conversations/:id/envelopes` | Kirim kunci percakapan ke perangkat anggota lain |
| PUT, DELETE | `/v1/blocks/:userId` | Blokir seseorang, dan buka lagi. Dijawab dengan chat 1-on-1-nya |
| POST | `/v1/reports` | Laporkan seseorang, maksimal 20 kali sehari |
| POST | `/v1/uploads` | Minta alamat untuk mengunggah file, berlaku 1 jam. `null` kalau filenya sudah sampai |
| GET | `/v1/files/:id` | Minta alamat untuk mengunduh file, berlaku 5 menit |

### Event Socket.IO

| Event | Arah | Isi |
|---|---|---|
| `message:send` | Aplikasi ke server | Pesan baru, dibalas dengan `seq`. Ditolak dengan `conflict` kalau daftar perangkat yang dipakai sudah berubah |
| `message:new` | Server ke aplikasi | Pesan masuk, juga ke perangkat lain milik pengirim. Dibalas dengan `visible`: apakah Chatara sedang terlihat di layar. Kalau tidak, server mengirim notifikasi |
| `receipt:send` | Aplikasi ke server | Pesan sudah sampai (`delivered`) atau dibaca (`read`) hingga `seq` tertentu |
| `receipt:new` | Server ke aplikasi | Kabar yang sama, hanya ke pengirim pesannya dan perangkat lain milik pembacanya |
| `typing` | Dua arah | Sedang mengetik di percakapan tertentu. Tidak disimpan, dan diulang selama masih mengetik |
| `presence:active` | Aplikasi ke server | Chatara mulai atau berhenti terlihat di layar |
| `presence:watch` | Aplikasi ke server | Mulai melihat status satu orang, atau berhenti |
| `presence` | Server ke aplikasi | Online atau terakhir dilihat, untuk orang yang sedang dilihat |
| `envelopes:new` | Server ke aplikasi | Ada kiriman kunci untuk perangkat ini, yang bisa diambil lewat `/v1/keys/inbox` |
| `conversation:updated` | Server ke aplikasi | Grup baru, atau judul, foto, dan anggotanya berubah. Berisi data grup terbaru dan catatan perubahannya sebagai pesan `system`. Juga dikirim ke perangkat sendiri setelah memblokir seseorang atau membukanya lagi |
| `user:updated` | Server ke aplikasi | Profil sendiri atau teman chat berubah. Berisi profil terbarunya, tanpa nomor kalau akunnya dihapus |
| `call:start` | Aplikasi ke server | Mulai menelepon. Dibalas dengan izin memakai server TURN, atau alasan penolakannya |
| `call:incoming` | Server ke aplikasi | Berdering, ke semua perangkat yang ditelepon. Dibalas seperti `message:new` |
| `call:answer` | Aplikasi ke server | Mengangkat. Hanya perangkat pertama yang berhasil |
| `call:answered` | Server ke aplikasi | Sudah diangkat, ke penelepon |
| `call:signal` | Dua arah | Data untuk menyambungkan dua perangkat, terkunci. Server hanya meneruskannya |
| `call:resume` | Aplikasi ke server | Kembali ke panggilannya setelah sambungan ke server terputus |
| `call:end` | Aplikasi ke server | Menutup, membatalkan, atau menolak |
| `call:ended` | Server ke aplikasi | Selesai, atau sudah diangkat di perangkat lain |

Semua bentuk data didefinisikan di `packages/shared` dengan Zod. Server menolak data yang tidak cocok dengan skemanya.

## Keamanan dan privasi

- **OTP:** berlaku 5 menit, maksimal 5 kali salah, dan permintaannya dibatasi per nomor dan per IP.
- **Token:** token akses berlaku 15 menit. Token refresh diganti setiap dipakai dan bisa dicabut per perangkat.
- **Penyimpanan token:** SecureStore di mobile, cookie `httpOnly` di web, dan berkas yang dienkripsi dengan kunci akun sistem operasi di desktop.
- **Isi pesan:** dikunci di perangkat pengirim, dan hanya bisa dibuka di perangkat anggota percakapannya. Server tetap tahu siapa mengirim ke siapa, kapan, dan jenis pesannya. Batasnya dijelaskan di [bawah](#tentang-enkripsi-end-to-end).
- **Kunci enkripsi:** dibuat di perangkat dan disimpan dalam keadaan tersegel. Kunci penyegelnya ada di SecureStore di mobile, dienkripsi sistem operasi di desktop, dan dibungkus kunci yang tidak bisa dikeluarkan dari browser di web. Semuanya dihapus saat keluar.
- **Kontak:** hanya nomornya yang dikirim ke server, dicocokkan, lalu tidak disimpan. Nama di buku kontak tidak pernah keluar dari HP.
- **Hak akses:** server selalu mengecek keanggotaan percakapan di setiap permintaan dan event.
- **File:** dikunci di perangkat pengirim, masing-masing dengan kuncinya sendiri. Diunggah dan diunduh lewat alamat sementara, dan hanya oleh anggota yang bisa melihat pesannya. Maksimal 100 MB per file, dan 2 GB per akun sehari.
- **Foto profil:** tidak dikunci. Bisa dilihat semua yang sudah login dan tahu nomornya, sama seperti nama. Foto grup hanya untuk anggotanya. Setelah diganti atau dihapus, yang lama tidak bisa dibuka lagi.
- **Hapus pesan:** isi, semua versi editnya, dan filenya hilang dari server saat itu juga, dan dari perangkat lain begitu tersambung. Yang bisa mengedit dan menghapus hanya pengirimnya.
- **Hapus akun:** nomor, nama, foto, kunci akun, cadangan kunci, dan daftar blokirnya hilang dari server saat itu juga, dan semua perangkatnya keluar. Yang tersisa hanya pesan terkunci milik penerimanya, catatan grup, kunci publik perangkatnya, dan laporan tentangnya, tanpa nama dan nomor. Nomornya bisa mendaftar lagi sebagai akun baru.
- **Blokir:** server menolak semua pesan di chat 1-on-1 itu dari kedua sisi, termasuk edit dan hapus. Keduanya juga tidak bisa saling melihat status online atau memasukkan ke grup.
- **Telepon:** suara dan gambar dienkripsi langsung antara dua perangkat oleh WebRTC, juga saat lewat server TURN. Data untuk menyambungkannya dikunci seperti pesan, jadi server tidak bisa menyelipkan diri di tengah. Selama berbicara, keduanya bisa mengetahui alamat IP satu sama lain. Sebelum diangkat, tidak ada alamat yang dikirim.
- **HP terkunci:** panggilan masuk bisa diangkat tanpa membuka kunci, tetapi yang terlihat hanya layar panggilannya. Chat di baliknya baru bisa dibuka setelah kuncinya dibuka.
- **Status online:** hanya terlihat oleh orang yang pernah dibalas di chat 1-on-1, dan bisa disembunyikan. Yang menyembunyikannya juga tidak melihat status orang lain.
- **Foto dan video:** lokasi dan data kamera di dalamnya dibuang di perangkat pengirim, sebelum diunggah. Yang dikirim lewat pilihan **File** dikirim apa adanya.
- **Grup:** anggota baru hanya melihat pesan sejak ia bergabung, dan yang sudah keluar tidak menerima apa pun lagi. Mengubah judul dan anggota hanya bisa oleh admin.
- **Tidak ada sisa di HP:** jawaban server dikirim dengan `no-store`, jadi tidak ada salinannya di luar penyimpanan Chatara, yang dihapus saat keluar.
- **Notifikasi:** hanya berisi nama pengirim atau judul grup, dan "Pesan baru" atau kabar panggilannya. Isi pesannya tidak ikut. Di Android, nama itu lewat server Google.
- **Desktop:** halamannya tidak punya akses ke Node.js, tidak bisa pindah ke alamat luar, dan hanya menjalankan skrip dari dalam aplikasinya sendiri. Aplikasi yang sudah dipasang menolak terbuka kalau isinya diganti (Windows dan macOS).
- **Log server:** tanpa alamat IP, isi permintaan ke database, dan isi pesan. Dibuang setelah 30 hari.
- **Cadangan database:** dikunci sebelum keluar dari server, dan dihapus setelah 14 hari.
- **Rahasia:** file `.env`, keystore Android, dan kunci dari Firebase tidak pernah masuk Git.

### Tentang enkripsi end-to-end

Isi pesan, file, dan sinyal telepon sudah terkunci, di chat 1-on-1 dan grup. Tetapi **belum ditinjau orang yang paham kriptografi**. Sampai itu dilakukan, jangan mengiklankan Chatara sebagai "terenkripsi end-to-end", dan jangan mengandalkannya untuk hal yang berisiko.

Untuk memastikan server tidak menyelipkan diri, cocokkan 60 angka **Kode keamanan** di halaman info kontak dengan yang tampil di HP lawan bicara. Kalau kodenya berubah, chatnya menampilkan pemberitahuan. Pemberitahuan juga muncul kalau ada anggota grup yang tidak tercatat siapa yang menambahkannya, dan pesanmu ke grup itu menunggu sampai kamu menyetujuinya.

Karena server tidak bisa membaca pesan, pencariannya nanti dilakukan di perangkat, bukan di server.

Enkripsinya tidak dibuat sendiri, tetapi memakai [vodozemac](https://docs.rs/vodozemac/) dari Matrix (lisensi Apache-2.0). Cara kerjanya, termasuk apa yang tidak dilindungi, ada di [rancangan enkripsi](docs/enkripsi.md).

## Menjalankan projek

### Yang perlu dipasang

- [Node.js](https://nodejs.org) versi 24 atau lebih baru
- pnpm, pasang dengan `npm install -g pnpm`
- [Docker Desktop](https://www.docker.com/products/docker-desktop/), untuk PostgreSQL dan Redis
- Git
- [Android Studio](https://developer.android.com/studio), hanya untuk aplikasi Android

### Langkah

Buka terminal di folder projek, lalu jalankan berurutan:

```bash
# 1. Pasang semua paket
pnpm install

# 2. Buat file pengaturan. Nilai bawaannya sudah cocok untuk komputer lokal
copy .env.example .env        # Windows
cp .env.example .env          # macOS / Linux

# 3. Nyalakan PostgreSQL dan Redis (Docker Desktop harus sudah terbuka)
pnpm db:up

# 4. Siapkan database
pnpm db:migrate

# 5. Jalankan server dan web
pnpm dev
```

Buka http://localhost:5173. Kalau berhasil, tampil halaman **"Masuk atau daftar"**. Isi nomor HP apa saja, lalu ambil kodenya di terminal tempat `pnpm dev` berjalan. Kalau ada yang mati, halaman itu menyebut bagian mana dan cara menyalakannya.

| Perintah | Fungsi |
|---|---|
| `pnpm dev` | Jalankan server dan web sekaligus |
| `pnpm db:up`, `pnpm db:down` | Nyalakan dan matikan PostgreSQL dan Redis. Datanya tetap tersimpan |
| `pnpm turn:up`, `pnpm turn:down` | Nyalakan dan matikan server TURN untuk mencoba [telepon antarjaringan](#telepon-antarjaringan) |
| `pnpm db:generate` | Buat file migrasi setelah mengubah `apps/server/src/db/schema.ts` |
| `pnpm db:migrate` | Terapkan migrasi ke database |
| `pnpm desktop` | Build lalu buka aplikasi desktop |
| `pnpm crypto:build` | Buat ulang pustaka enkripsi di dalam Docker. Hanya perlu setelah mengubah `packages/crypto/rust` |
| `pnpm test` | Semua tes |
| `pnpm lint` | Cek gaya kode |
| `pnpm format` | Rapikan kode otomatis |
| `pnpm check` | Lint, cek tipe, tes, dan build sekaligus. Jalankan sebelum push |

| Alamat | Isi |
|---|---|
| http://localhost:5173 | Web |
| http://localhost:4000/health | Status server, database, dan Redis |
| `127.0.0.1:5433` | PostgreSQL |
| `127.0.0.1:6380` | Redis |

Selama pengembangan, kode OTP hanya dicetak di terminal server. Tidak perlu berlangganan layanan SMS dulu.

### Notifikasi di browser

Notifikasi mati sampai kuncinya diisi. Buat sepasang kunci, salin ke `.env`, isi juga `VAPID_SUBJECT`, lalu jalankan ulang `pnpm dev`:

```bash
pnpm --filter @chatara/server push:keys
```

Setelah ada satu chat, ajakan menyalakan notifikasi muncul di atas daftar chat. Browser hanya mengizinkannya di `localhost` atau alamat HTTPS, dan tidak di jendela penyamaran. Di iPhone, Chatara harus ditambahkan ke layar utama dulu.

Jangan mengganti kunci di server yang sudah dipakai. Semua browser berhenti menerima notifikasi sampai Chatara dibuka lagi di sana.

### Telepon antarjaringan

Menelepon langsung bisa dicoba tanpa pengaturan apa pun, asalkan kedua perangkatnya di jaringan yang sama. Browser hanya mengizinkan mikrofon dan kamera di `localhost` atau alamat HTTPS.

Untuk perangkat di jaringan yang berbeda dibutuhkan server TURN. Di komputer lokal, jalankan `pnpm turn:up`, lalu isi `.env` dan jalankan ulang `pnpm dev`:

```bash
TURN_URL=turn:10.0.2.2:3478     # dilihat dari emulator Android
TURN_SECRET=hanya-untuk-komputer-lokal-bukan-produksi
```

Browser di komputer yang sama memakai `turn:127.0.0.1:3478`, dan harus dibuka dengan `--allow-loopback-in-peer-connection`. Beberapa alamat bisa diisi sekaligus, dipisahkan dengan koma.

### Aplikasi Android

Nyalakan emulator dari Android Studio, biarkan `pnpm dev` tetap berjalan, lalu di terminal lain:

```bash
pnpm --filter @chatara/mobile android
```

Perintah ini membuat aplikasinya, memasangnya di emulator, lalu menjalankannya. Yang pertama bisa makan waktu belasan menit karena mengunduh banyak pustaka. Setelah itu, perubahan kode langsung tampil tanpa build ulang. Build ulang hanya perlu kalau `app.json`, `google-services.json`, isi `apps/mobile/modules`, atau paket yang dipasang berubah.

- Variabel `ANDROID_HOME` harus menunjuk ke folder Android SDK, dan `JAVA_HOME` ke JDK 17 atau 21.
- Folder `apps/mobile/android` dibuat otomatis dari `app.json`, jadi jangan diubah manual. Kode Android yang ditulis sendiri ada di `apps/mobile/modules`. `calls` berisi dering, layar panggilan di atas layar kunci, dan menjaga panggilan tetap jalan di latar belakang. `crypto` menghubungkan pustaka enkripsinya.
- Kalau build berhenti dengan pesan `insufficient memory`, tutup aplikasi lain, termasuk emulatornya, lalu ulangi. Yang sudah selesai tidak diulang.
- Kalau di Windows muncul `Unable to resolve "@chatara/shared"`, buka foldernya dengan huruf drive besar, misalnya `cd D:\Projek\Chatara`, bukan `d:\`.

Untuk HP sungguhan, aktifkan USB debugging, sambungkan lewat kabel, lalu:

```bash
adb reverse tcp:4000 tcp:4000
$env:EXPO_PUBLIC_API_URL="http://localhost:4000"        # Windows
export EXPO_PUBLIC_API_URL=http://localhost:4000        # macOS / Linux
pnpm --filter @chatara/mobile android
```

### Notifikasi di Android

Tanpa langkah ini aplikasinya tetap jalan, hanya tidak menerima notifikasi, dan telepon tidak berdering selama aplikasinya ditutup. Yang dibutuhkan satu projek [Firebase](https://console.firebase.google.com) (gratis) dan dua berkas dari sana:

1. Tambahkan aplikasi Android dengan nama paket `id.chatara.app`, lalu simpan `google-services.json` di `apps/mobile/`.
2. Di **Setelan projek > Akun layanan**, tekan **Buat kunci pribadi baru**. Simpan berkasnya di folder utama, lalu tulis namanya di `FCM_CREDENTIALS` dalam `.env`.
3. Jalankan ulang `pnpm dev`, lalu build ulang aplikasinya.

Kunci akun layanan bisa dipakai siapa pun untuk mengirim notifikasi atas nama Chatara, jadi jangan dibagikan. Kedua berkas sudah diabaikan Git. Emulatornya harus yang memiliki layanan Google (Google APIs atau Google Play).

### Aplikasi desktop

Biarkan `pnpm dev` tetap berjalan, lalu di terminal lain:

```bash
pnpm desktop
```

Menutup jendelanya hanya menyembunyikannya ke tray. Untuk benar-benar keluar, klik kanan ikonnya di tray, lalu pilih **Keluar dari aplikasi**.

Membuat installer untuk sistem operasi yang sedang dipakai, setelah aplikasinya di-build. Hasilnya di `apps/desktop/release/`:

```bash
pnpm --filter @chatara/desktop installer
```

Alamat servernya ikut disimpan saat build, bawaannya `http://127.0.0.1:4000`. Untuk server lain, isi variabel `CHATARA_SERVER_URL` sebelum build.

Installer untuk Windows, macOS, dan Linux dibuat GitHub Actions setiap `apps/desktop` berubah, lalu dipasang dan dibuka di mesin yang masih bersih. Khusus Mac Apple Silicon, installernya dibuat tetapi belum pernah dicoba, karena mesinnya di GitHub sedang penuh. Hasilnya bisa diunduh dari halaman Actions selama 7 hari.

### Server produksi dan rilis

- [Menjalankan server produksi](docs/produksi.md): menyalakan, memperbarui, mencadangkan, dan memulihkan.
- [Merilis versi baru](docs/rilis.md): keystore Android, tag versi, dan halaman unduhan.

Untuk mengukur kekuatan server, jalankan uji beban saat servernya menyala. Angkanya berarti jumlah pengguna, lamanya dalam detik, dan pesan per menit dari setiap pengguna. Data buatannya dihapus lagi, tetapi jangan dijalankan ke server yang sedang dipakai orang.

```bash
pnpm --filter @chatara/server load 200 30 12
```

### Variabel di `.env`

| Nama | Keterangan |
|---|---|
| `HOST`, `PORT` | Alamat server, bawaannya `127.0.0.1` dan `4000` |
| `DATABASE_URL` | Alamat PostgreSQL |
| `REDIS_URL` | Alamat Redis |
| `JWT_SECRET` | Teks acak panjang untuk menandatangani token, mulai Tahap 1 |
| `OTP_PROVIDER` | `console` saat pengembangan, nama layanan SMS saat produksi. Mulai Tahap 1 |
| `STORAGE_DRIVER` | Tempat foto dan file: `local` (folder di komputer) atau `s3` |
| `STORAGE_DIR` | Folder untuk `local`, dihitung dari folder utama |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Hanya untuk `s3`. Bucket-nya tertutup untuk umum, dan CORS-nya mengizinkan `GET` dan `PUT` dari alamat versi web |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Kunci Web Push dan alamat kontak pengelola server. Diisi semua, atau dikosongkan semua |
| `FCM_CREDENTIALS` | Nama berkas kunci akun layanan Firebase untuk notifikasi Android, dihitung dari folder utama |
| `TURN_URL`, `TURN_SECRET` | Alamat server TURN, dan rahasia yang sama dengan `static-auth-secret` di sana. Diisi keduanya, atau dikosongkan keduanya |
| `RELEASES_REPO` | Tempat rilisnya di GitHub, contohnya `pemilik/repo`. Kosong berarti tidak ada pemberitahuan versi baru |
| `ANNOUNCEMENT` | Pengumuman di atas daftar chat semua pengguna, maksimal 300 karakter |
| `ALERT_URL` | Alamat yang menerima kabar kesalahan server |
| `VITE_OPERATOR`, `VITE_CONTACT`, `VITE_LEGAL_DATE`, `VITE_SERVER_COUNTRY`, `VITE_SMS_SERVICE` | Isi halaman kebijakan privasi dan syarat layanan. Dibaca saat versi web di-build |

Server produksi memakai berkas `.env` lain, yang contohnya ada di `infra/production/.env.example`.

## Tahap pengerjaan

Dikerjakan berurutan. Satu tahap dianggap selesai kalau syarat **Selesai kalau** terpenuhi, bukan hanya kalau kodenya sudah ada.

| Tahap | Isi | Status |
|---|---|---|
| 0 | Persiapan | Sedang dikerjakan |
| 1 | Login dan chat 1-on-1 di web | Selesai |
| 2 | Aplikasi Android dan notifikasi | Selesai di emulator, belum dicoba di HP dan iPhone sungguhan |
| 3 | Grup, media, dan status pesan | Selesai |
| 4 | Aplikasi desktop | Selesai di Windows. Di macOS dan Linux baru dicoba dipasang dan dibuka |
| 5 | Telepon dan video call | Selesai di web, desktop, dan emulator. Belum dicoba antara WiFi dan data seluler |
| 6 | Enkripsi end-to-end | Selesai, tetapi belum ditinjau orang yang paham kriptografi |
| 7 | Rilis tanpa toko aplikasi | Sedang dikerjakan. Yang tersisa: VPS, layanan SMS, keystore, dan rilis pertama |

### Tahap 0: Persiapan

- [x] Tentukan nama
- [x] Buat logo dan ikon aplikasi
- [x] Tulis README dan rancangan
- [x] Buat repo di GitHub dan push pertama
- [ ] Cek nama Chatara di DJKI dan domain
- [x] Buat `.gitignore`
- [x] Siapkan monorepo pnpm + Turborepo
- [x] Buat `apps/server` dengan satu alamat `/health`
- [x] Buat `apps/web` kosong yang memanggil `/health`
- [x] Buat `packages/shared` dan pastikan dipakai server dan web
- [x] Docker Compose untuk PostgreSQL dan Redis
- [x] Taruh `ci.yml` di `.github/workflows/`, lalu pastikan GitHub Actions hijau setelah push

**Selesai kalau:** orang baru bisa mengikuti bagian [Langkah](#langkah) dari nol sampai web tampil dan terhubung ke server.

### Tahap 1: Login dan chat 1-on-1 di web

**Login dan profil**
- [x] Tabel `users` dan `devices`
- [x] Minta dan verifikasi OTP, lengkap dengan pembatas percobaan
- [x] Token akses dan token refresh
- [x] Halaman login dan isi profil
- [x] Daftar perangkat dan tombol keluarkan perangkat

**Chat**
- [x] Tabel `conversations`, `conversation_members`, `messages`
- [x] Cari pengguna lewat nomor HP dan mulai chat
- [x] `message:send` dan `message:new` lewat Socket.IO
- [x] Nomor urut `seq` dibuat dalam satu transaksi database
- [x] `packages/client-core`: antrean kirim, kirim ulang, dan sinkron
- [x] Simpan riwayat di IndexedDB
- [x] Daftar chat, layar chat, dan muat pesan lama saat digulir ke atas

**Keputusan**
- [x] Putuskan pustaka enkripsi end-to-end: vodozemac

**Selesai kalau:** dua akun di dua browser bisa saling chat. Matikan internet, tulis 10 pesan, nyalakan lagi: kesepuluhnya terkirim, urut, dan tidak ada yang dobel.

### Tahap 2: Aplikasi Android dan notifikasi

- [x] Buat `apps/mobile` dengan Expo dan development build (bukan Expo Go)
- [x] Pakai ulang `packages/client-core` dengan penyimpanan SQLite
- [x] Layar login, profil, dan daftar perangkat
- [x] Layar daftar chat dan chat
- [x] Izin kontak, dan cari teman dari kontak
- [x] Notifikasi FCM untuk Android
- [x] Versi web bisa dipasang di layar utama (PWA), dengan notifikasi Web Push
- [x] Ketuk notifikasi langsung membuka chat yang benar
- [x] Login web lewat scan QR dari HP
- [x] Pasang ikon dan splash dari `assets/logo/png`

**Selesai kalau:** notifikasi masuk saat aplikasi ditutup di HP Android sungguhan, juga di iPhone yang memasang versi web di layar utama, dan chat yang sama terlihat identik di semuanya.

### Tahap 3: Grup, media, dan status pesan

**Grup**
- [x] Buat grup dan ubah judulnya
- [x] Tambah dan keluarkan anggota, atur admin
- [x] Anggota baru tidak bisa melihat pesan sebelum bergabung

**Media**
- [x] Unggah langsung ke penyimpanan file, dengan persentase
- [x] Kompres foto dan buat gambar kecil sebelum dikirim
- [x] Kirim video, file, dan pesan suara
- [x] Foto profil dan foto grup

**Status dan interaksi**
- [x] Centang satu, dua, dan terbaca, termasuk untuk grup
- [x] Sedang mengetik, online, dan terakhir dilihat, dengan opsi menyembunyikan
- [x] Balas, edit, dan hapus pesan
- [x] Blokir dan laporkan pengguna

**Selesai kalau:** grup 50 anggota berjalan lancar, foto terkirim di jaringan lambat, dan pengguna yang diblokir benar-benar tidak bisa mengirim pesan.

### Tahap 4: Aplikasi desktop

- [x] Buat `apps/desktop` yang memuat hasil build `apps/web`
- [x] Notifikasi sistem dan jumlah pesan belum dibaca di ikon
- [x] Ikon di tray, dan tetap berjalan saat jendela ditutup
- [x] Seret file ke jendela untuk mengirim
- [x] Update otomatis
- [x] Installer Windows, macOS, dan Linux, dibuat di GitHub Actions

**Selesai kalau:** installer bisa dipasang di komputer bersih, notifikasi muncul, dan versi lama bisa memperbarui dirinya sendiri.

### Tahap 5: Telepon dan video call

- [x] Sinyal panggilan lewat Socket.IO
- [x] Server TURN (coturn), supaya panggilan tetap tersambung di jaringan kantor dan seluler
- [x] Telepon suara 1-on-1
- [x] Video call 1-on-1, ganti kamera, matikan mikrofon
- [x] Layar panggilan masuk seperti telepon biasa di Android. Di iPhone hanya berupa notifikasi, karena lewat web
- [x] Riwayat panggilan

**Selesai kalau:** panggilan tersambung antara WiFi dan data seluler, dan HP Android berdering walau aplikasinya ditutup.

### Tahap 6: Enkripsi end-to-end

- [x] Percobaan kecil pustaka pilihan di mobile, web, dan desktop
- [x] Kunci per perangkat, disimpan aman di perangkat
- [x] Enkripsi chat 1-on-1, lalu grup
- [x] Enkripsi file sebelum diunggah
- [x] Enkripsi sinyal telepon
- [x] Layar verifikasi kode keamanan antara dua pengguna
- [x] Cadangan riwayat yang juga terenkripsi
- [ ] Minta tinjauan dari orang yang paham kriptografi

**Selesai kalau:** isi `payload` di database tidak bisa dibaca pengelola server, dan perangkat baru tetap bisa bergabung dengan aman.

### Tahap 7: Rilis tanpa toko aplikasi

Chatara tidak dipublikasikan di Google Play dan App Store. Cara memasangnya:

| Platform | Cara memasang |
|---|---|
| Android | Unduh file APK dari halaman unduhan |
| iPhone | Buka versi web di Safari, lalu pilih "Tambah ke Layar Utama" |
| Windows, macOS, Linux | Unduh installer dari halaman unduhan |
| Web | Buka alamatnya di browser |

> **Aturan baru Android.** Google mulai mewajibkan identitas developer terdaftar untuk aplikasi Android. Sejak 30 September 2026 aturan ini berlaku di Indonesia, Thailand, Brasil, dan Singapura untuk aplikasi dari toko yang ikut serta. Pada 2027 cakupannya diperluas ke semua aplikasi, termasuk APK yang dibagikan langsung. Akun *limited distribution* gratis, tidak butuh KTP, dan cukup untuk maksimal 50 perangkat. Info resmi: https://developer.android.com/developer-verification

**Server**
- [x] Konfigurasi server produksi dengan HTTPS, cadangan database otomatis, dan pemantauan error. Sudah dicoba di Docker lokal, termasuk memulihkan dari cadangan
- [ ] Pasang di VPS, lalu coba pulihkan cadangannya di sana
- [ ] Layanan SMS untuk OTP sungguhan
- [x] Uji beban

**Aplikasi**
- [x] Hapus akun dari dalam aplikasi
- [x] Kebijakan privasi dan syarat layanan, disesuaikan dengan UU Pelindungan Data Pribadi. Nama pengelola dan kontaknya diisi saat dipasang di server
- [x] Pemberitahuan versi baru di Android, karena tidak ada update otomatis dari toko

**Distribusi**
- [ ] Buat keystore, lalu APK bertanda tangan lewat GitHub Actions ([caranya](docs/rilis.md)). Simpan keystore dan cadangannya di luar repo, karena tanpa file itu aplikasi yang sudah terpasang tidak bisa diperbarui
- [ ] Daftar akun *limited distribution* Android
- [x] Halaman unduhan di web Chatara
- [x] Panduan singkat memasang di Android dan iPhone, lengkap dengan gambar. Langkah di iPhone belum dicocokkan dengan iPhone sungguhan
- [ ] Tanda tangan digital installer desktop (opsional, tanpa ini Windows dan macOS menampilkan peringatan)

**Selesai kalau:** Chatara bisa dipasang dari halaman unduhan di perangkat yang belum pernah dipakai mengembangkannya, dan pemulihan database dari cadangan sudah pernah dicoba dan berhasil.

## Pengujian

| Jenis | Alat | Yang diuji |
|---|---|---|
| Unit | Vitest | Logika di `shared` dan `client-core`, penyimpanan di web dan mobile |
| Integrasi | Vitest + PostgreSQL di Docker | API, hak akses, dan nomor urut |
| End-to-end web | Playwright | Dua browser saling chat |
| End-to-end mobile | Maestro | Login, kirim pesan, buka notifikasi |

Belum ada penguji lain, jadi pengujian manual dilakukan sendiri dengan dua akun: satu di HP Android, satu di browser atau emulator.

Skenario yang wajib selalu lolos:

1. Pesan yang sama dikirim dua kali hanya tersimpan sekali.
2. Dua orang mengirim bersamaan, urutannya sama di semua perangkat.
3. Internet putus di tengah pengiriman, pesan tetap sampai.
4. Orang yang bukan anggota tidak bisa membaca atau mengirim ke percakapan.
5. Perangkat yang dikeluarkan langsung kehilangan akses.
6. Panggilan yang diangkat di satu perangkat berhenti berdering di perangkat lain, dan riwayatnya hanya tercatat sekali.

## Aturan kerja

- Cabang `main` harus selalu bisa dijalankan.
- Satu fitur satu cabang, contoh `fitur/login-otp` atau `perbaikan/pesan-dobel`.
- Pesan commit singkat dan jelas, contoh `server: tambah batas percobaan OTP`.
- Perubahan database selalu lewat migrasi Drizzle, tidak pernah diubah manual.
- Setiap selesai mengerjakan sesuatu, centang daftarnya di [Tahap pengerjaan](#tahap-pengerjaan).
- Keputusan besar dicatat singkat di `docs/keputusan.md`: apa yang dipilih dan alasannya.

## Keputusan yang masih terbuka

| Pertanyaan | Harus diputuskan | Pilihan sementara |
|---|---|---|
| Nama Chatara aman secara merek? | Sebelum rilis, idealnya di Tahap 0 | Baru dicek lewat pencarian web, belum di DJKI |
| Lisensi kode | Sebelum rilis di Tahap 7 | Repo publik tanpa `LICENSE`: boleh dilihat, tidak boleh dipakai |
| ID aplikasi, contoh `id.chatara.app` | Sebelum APK pertama dibagikan | Belum. Kalau diganti, Android menganggapnya aplikasi lain |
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
| `png/icon-1024.png` | Expo, dan ikon di layar utama iPhone |
| `png/icon-play-store-512.png` | Cadangan, kalau nanti masuk Google Play |
| `png/android-foreground-1024.png`, `png/android-monochrome-1024.png` | Ikon adaptif Android, dengan warna latar `#5A1846` |
| `png/android-notification-96.png` | Ikon kecil di notifikasi Android |
| `png/icon-web-192.png`, `png/icon-rounded-512.png` | Aplikasi web |
| `png/splash-1024.png`, `png/splash-dark-1024.png` | Layar pembuka di mode terang dan gelap |
| `png/logo-light-704.png`, `png/logo-dark-704.png` | Logo lengkap di aplikasi Android |

## Lisensi

Belum ditentukan. Kodenya boleh dilihat, tetapi selama belum ada file `LICENSE`, semua hak ada pada pemilik projek.
