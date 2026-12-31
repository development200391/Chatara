# Menjalankan server produksi

Semua yang dibutuhkan server Chatara berjalan di satu VPS dengan Docker, dan pengaturannya ada di [`infra/production/`](../infra/production). Tidak ada bagian yang terikat ke satu penyedia, jadi bisa dipindah kapan saja.

| Layanan | Tugas |
|---|---|
| `web` | Versi web, halaman unduhan, dan HTTPS otomatis (Caddy) |
| `server` | API dan Socket.IO |
| `migrate` | Menyesuaikan tabel database setiap ada versi baru, lalu selesai |
| `postgres` | Database |
| `backup` | Mencadangkan database, dan menguji cadangannya |
| `redis` | Data sementara: kode OTP, batas percobaan, dan siapa yang online |
| `turn` | Perantara telepon antarjaringan (coturn) |

Foto dan file tidak disimpan di VPS, tetapi di penyimpanan yang kompatibel S3. Cadangan database juga dikirim ke sana, ke bucket lain. Jadi kalau VPS-nya hilang, tidak ada data yang ikut hilang.

## Yang perlu disiapkan

- VPS dengan Linux, Docker 27 atau lebih baru, dan alamat IP publik. RAM 2 GB cukup untuk mulai: semua layanan memakai sekitar 250 MB saat menganggur, dan sisanya untuk membangun versi baru.
- Domain yang DNS-nya menunjuk ke VPS itu.
- Dua bucket yang kompatibel S3 dan tertutup untuk umum, masing-masing dengan kunci aksesnya sendiri:
  - **File.** Atur CORS-nya supaya mengizinkan `GET` dan `PUT` dengan header `content-type` dari `https://` domainmu.
  - **Cadangan.** Kuncinya hanya boleh menjangkau bucket ini.

## Menyalakan pertama kali

1. Buka port di firewall VPS:

   | Port | Untuk |
   |---|---|
   | 80/tcp, 443/tcp, 443/udp | Web dan API |
   | 3478/tcp, 3478/udp | TURN |
   | 49152 sampai 50175/udp | Suara dan gambar yang lewat TURN |

2. Unduh kodenya, lalu atur supaya log dibuang setelah 30 hari:

   ```bash
   git clone https://github.com/development200391/Chatara.git
   cd Chatara/infra/production
   sudo mkdir -p /etc/systemd/journald.conf.d
   sudo cp journald.conf /etc/systemd/journald.conf.d/chatara.conf
   sudo systemctl restart systemd-journald
   ```

3. Salin `.env.example` menjadi `.env`, lalu isi. Simpan salinannya di pengelola kata sandi. **Tanpa `BACKUP_PASSWORD`, cadangan database tidak bisa dibuka lagi oleh siapa pun.**
4. Untuk notifikasi Android, buat folder `secrets/`, taruh berkas kunci Firebase di dalamnya, lalu tulis nama berkasnya di `FCM_FILE`.
5. Nyalakan:

   ```bash
   docker compose up -d --build
   ```

6. Buka `https://domainmu/health`. Kalau semuanya siap, isinya `"status":"ok"`. Baca juga halaman `/privasi` dan `/syarat`: yang belum diisi tertulis "[belum diisi]".

Selama `OTP_PROVIDER=console`, kode OTP hanya muncul di log server (`docker compose logs server`), bersama nomornya. Itu cukup untuk mencoba sendiri, tetapi tidak boleh dipakai untuk orang lain.

## Memperbarui

```bash
git pull
docker compose up -d --build
```

Sambungan pengguna terputus beberapa detik, lalu aplikasinya menyambung lagi sendiri.

## Cadangan database

Setiap perubahan dikirim ke bucket cadangan paling lama satu menit kemudian, dan salinan lengkapnya dibuat setiap hari pukul 02.30 WIB. Keduanya dikunci sebelum keluar dari VPS, dan disimpan 14 hari. Setiap Minggu pagi, cadangan terbaru dipulihkan ke folder sementara untuk memastikan isinya memang bisa dipakai.

| Perintah | Fungsi |
|---|---|
| `docker compose exec backup pgbackrest info` | Lihat daftar cadangan |
| `docker compose exec backup /backup/cadangkan.sh` | Buat salinan sekarang |
| `docker compose exec backup /backup/coba-pulih.sh` | Uji pemulihannya sekarang, tanpa menyentuh database yang asli |

### Memulihkan

```bash
sh pulihkan.sh                            # sampai perubahan terakhir
sh pulihkan.sh "2027-01-31 14:05:00+07"   # sampai waktu itu saja
```

Di VPS baru, ikuti langkah menyalakan nomor 1 sampai 4 dengan `.env` yang lama, jalankan `docker compose build`, lalu `sh pulihkan.sh`. Pastikan VPS lama sudah mati, karena dua server tidak boleh mengisi bucket cadangan yang sama.

Pernah dicoba di komputer pengembangan dengan penyimpanan S3 tiruan: ke waktu tertentu (20 detik), dan ke server yang masih kosong (30 detik). Di VPS sungguhan belum. Coba sekali di sana sebelum dipakai orang lain.

Yang perlu diketahui:

- **Perubahan di menit terakhir bisa hilang.** Pesan yang terkirim saat itu mungkin hanya ada di sebagian perangkat, dan sebagian kecil perangkat harus masuk lagi.
- **Jangan memulihkan ke waktu yang jauh di belakang kalau tidak terpaksa.** Semua perangkat yang tokennya sudah diperbarui sejak saat itu harus masuk lagi. Akun yang sudah dihapus juga muncul kembali, dan wajib dihapus ulang.

## Kekuatan

Hasil uji beban di komputer pengembangan, dengan setiap orang mengirim 12 pesan per menit dan seperlimanya ke grup berisi 50 orang:

| Pengguna aktif bersamaan | Pesan per detik | Setengah pesan dijawab dalam | 95% dijawab dalam |
|---|---|---|---|
| 200 | 40 | 24 ms | 35 ms |
| 1.000 | 177 | 0,8 detik | 1,8 detik |

Jadi batasnya di komputer itu sekitar 1.000 orang yang mengobrol di saat yang sama. Tidak ada pesan yang hilang dan tidak ada sambungan yang putus. Angka di VPS bisa berbeda, jadi ulangi di sana sebelum dibuka untuk umum. Caranya ada di [README](../README.md#server-produksi-dan-rilis).

## Pemantauan

Isi `ALERT_URL` dengan alamat yang menerima teks lewat `POST`, contohnya topik di [ntfy](https://ntfy.sh) dengan nama acak. Yang dikabarkan ke sana:

- kesalahan di server, paling sering setiap 15 menit. Isinya hanya jenis dan tempat kesalahannya, tanpa data pengguna;
- cadangan yang gagal, atau disk yang sudah terisi 85%, dicek setiap jam;
- hasil uji pemulihan setiap Minggu pagi. Kalau kabar ini tidak datang, berarti penjadwalnya yang mati.

Server yang mati total tidak bisa mengabari siapa pun. Untuk itu, pakai layanan pemantau dari luar yang membuka `https://domainmu/health` setiap beberapa menit.

## Perintah pengelola

```bash
docker compose exec server node src/admin.ts laporan
docker compose exec server node src/admin.ts hapus +6281234567890
docker compose restart server
```

`laporan` menampilkan siapa yang dilaporkan, dan oleh berapa orang. `hapus` menghapus akun seperti tombol di dalam aplikasi, untuk pelanggar atau untuk orang yang meminta tetapi tidak bisa masuk lagi. Pastikan dulu bahwa yang meminta memang pemilik nomornya. Setelah itu server dijalankan ulang, supaya aplikasi yang sedang terbuka ikut tahu.

## Janji di kebijakan privasi

Halaman `/privasi` menulis hal-hal di bawah ini. Kalau pengaturannya diubah, halamannya harus ikut diubah.

| Yang dijanjikan | Diatur di |
|---|---|
| Log server paling lama 30 hari | `journald.conf` |
| Alamat IP tidak dicatat | `Caddyfile`, `apps/server/src/logging.ts`, dan `turn` di `compose.yml` |
| Cadangan database 14 hari | `PGBACKREST_REPO1_RETENTION_FULL` di `compose.yml` |
