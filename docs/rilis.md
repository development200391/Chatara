# Merilis versi baru

Installer desktop dan APK Android dibuat GitHub Actions dari satu tag, lalu dikumpulkan di halaman [Releases](https://github.com/development200391/Chatara/releases). Halaman `/unduh` dan pemberitahuan versi baru di Android membacanya dari sana.

## Sekali saja, sebelum rilis pertama

1. **Buat keystore Android** di luar folder projek. Kata sandinya diminta saat perintahnya berjalan:

   ```bash
   keytool -genkeypair -keystore chatara.keystore -alias chatara -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Chatara"
   ```

   **Simpan keystore dan kata sandinya di dua tempat.** Tanpa berkas ini, Chatara yang sudah terpasang tidak bisa diperbarui: penggunanya harus menghapus aplikasinya dulu, dan chat di HP itu ikut hilang.

2. Isi **Settings > Secrets and variables > Actions** di GitHub:

   | Jenis | Nama | Isi |
   |---|---|---|
   | Variable | `CHATARA_SERVER_URL` | Alamat server, contohnya `https://chatara.contoh.com` |
   | Secret | `ANDROID_KEYSTORE` | Isi keystore dalam base64: `base64 -w0 chatara.keystore` |
   | Secret | `ANDROID_KEYSTORE_PASSWORD` | Kata sandinya |
   | Secret | `GOOGLE_SERVICES_JSON` | Isi `google-services.json` |

3. Isi `RELEASES_REPO` di `.env` server produksi.
4. Daftarkan aplikasinya di akun *limited distribution* Android, dengan nama paket `id.chatara.app` dan sidik jari keystore tadi.

## Setiap rilis

1. Naikkan `version` di `apps/desktop/package.json` dan `apps/mobile/app.json` ke nomor yang sama, lalu gabungkan ke `main`.
2. Push tag dengan nomor itu, contohnya `v0.2.0`. Kalau nomornya tidak cocok, pembuatannya berhenti.
3. Periksa draf di halaman Releases: harus ada satu APK, satu `.exe`, dua `.dmg`, dan satu `.AppImage`. Pasang APK-nya di atas versi sebelumnya, untuk memastikan tanda tangannya sama.
4. Terbitkan.

Aplikasi desktop di Windows dan Linux mengunduh versi barunya sendiri, paling lambat 6 jam kemudian. Di Android muncul pemberitahuan di atas daftar chat, paling lambat 7 jam kemudian. Versi web ikut diperbarui bersama servernya.

Installer desktop belum ditandatangani, jadi Windows dan macOS menampilkan peringatan saat pertama dibuka. Di macOS, pembaruan otomatis juga baru bisa jalan setelah ada tanda tangan dari akun Apple Developer. Sebelum itu, versi barunya dipasang manual.
