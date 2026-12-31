# Rancangan enkripsi end-to-end

Dokumen ini menjelaskan cara Chatara mengunci pesan, apa yang dilindungi, dan apa yang tidak. Ditulis untuk yang mengerjakan kodenya dan untuk peninjau. Yang sudah jadi dan yang belum bisa dilihat di [README, Tahap 6](../README.md#tahap-6-enkripsi-end-to-end).

> **Belum ditinjau ahli kriptografi.** Sampai itu dilakukan, jangan mengandalkannya untuk hal yang berisiko.

## Yang ingin dicapai

- Server, database, cadangan database, dan penyimpanan file tidak pernah memegang isi pesan, isi file, atau kunci pembukanya.
- Server yang jahat tidak bisa menyisipkan perangkat ke akun seseorang, dan tidak bisa mengubah atau memalsukan pesan tanpa ketahuan.
- Kunci yang bocor hari ini tidak membuka pesan yang dikirim setelah kuncinya diganti.
- Perangkat baru tetap bisa membaca riwayat lama, dengan izin pemiliknya.

## Yang tidak dilindungi

- **Siapa, kapan, dan berapa banyak.** Server tetap tahu siapa berbicara dengan siapa, kapan, jenis pesannya, ukuran kasarnya, dan kabar terkirim atau dibaca.
- **Profil dan grup.** Nama, foto profil, judul grup, dan daftar anggota disimpan server tanpa enkripsi. Server yang jahat bisa menambah anggota ke grup, tetapi tidak diam-diam: pengirim menolak mengunci pesan untuk orang yang tidak terlihat di daftar anggotanya.
- **Pesan yang tidak disampaikan.** Server bisa menahan pesan. Yang tidak bisa dilakukannya adalah mengganti isinya.
- **Perangkat yang sudah dikuasai orang lain.** Pesan di perangkat tersimpan dalam keadaan terbuka, dijaga oleh kunci layar dan sistem operasinya.
- **Versi web.** Kodenya dikirim server setiap kali dibuka, jadi server yang dibobol bisa mengirim kode yang membocorkan pesan. Aplikasi Android dan desktop membawa kodenya sendiri.

## Bahan

Tidak ada algoritma buatan sendiri. Semuanya dari pustaka yang sudah dipakai luas, ditulis dalam Rust di `packages/crypto/rust`, dan jalan sebagai WebAssembly di web dan desktop, atau kode asli di Android.

| Untuk | Yang dipakai |
|---|---|
| Pesan antara dua perangkat | Olm (Double Ratchet) dari [vodozemac](https://docs.rs/vodozemac/) |
| Pesan di percakapan | Megolm dari vodozemac |
| Tanda tangan | Ed25519 |
| Kunci tersimpan, cadangan, dan file | XChaCha20-Poly1305 |
| Menurunkan kunci | HKDF-SHA256 |

vodozemac dikunci ke satu versi pasti. Versi sebelum 0.11.2 punya celah keamanan yang sudah diumumkan.

## Kunci

**Kunci akun.** 20 byte acak, dibuat di perangkat pertama. Dari sini diturunkan dua kunci: pasangan Ed25519 untuk menandatangani perangkat, dan kunci untuk cadangan. Setiap perangkat milik akun itu menyimpannya. Server hanya mendapat bagian publik dari kunci tanda tangannya. Kalau ditulis sebagai 32 huruf dan angka, inilah **kode pemulihan** yang disimpan pengguna.

**Kunci perangkat.** Setiap perangkat membuat akun Olm sendiri, berisi kunci identitas (Curve25519) dan kunci tanda tangan (Ed25519). Bagian publiknya ditandatangani kunci akun, bersama ID pengguna dan ID perangkatnya. Perangkat tanpa tanda tangan yang cocok dianggap tidak ada, apa pun kata server.

**Kunci sekali pakai.** Dititipkan di server supaya sesi bisa dimulai saat perangkat tujuannya sedang offline. Ditandatangani kunci perangkat, dan ditambah lagi kalau tinggal sedikit. Ada satu kunci cadangan untuk saat semuanya habis.

**Kunci percakapan.** Setiap perangkat pengirim punya satu sesi Megolm untuk setiap percakapan, baik chat berdua maupun grup.

**Kunci penyegel.** 32 byte acak yang tidak pernah keluar dari perangkatnya. Semua kunci di atas disegel dengan ini sebelum ditulis ke penyimpanan. Di Android disimpan di Keystore, di desktop dienkripsi oleh sistem operasi, dan di web dibungkus kunci WebCrypto yang tidak bisa diekspor.

## Mengirim pesan

1. Pengirim meminta daftar perangkat semua anggota, lalu membuang yang tanda tangannya tidak cocok.
2. Kalau belum ada kunci percakapan, atau sudah waktunya diganti, dibuat yang baru.
3. Kunci percakapan dikirim ke setiap perangkat yang belum memilikinya, masing-masing lewat sesi Olm.
4. Isi pesan dikunci sekali dengan kunci percakapan, lalu dikirim ke server seperti biasa.

Server menolak pesan yang daftar perangkatnya sudah kedaluwarsa. Pengirim lalu mengambil daftar yang baru dan mengulang, jadi perangkat yang baru masuk tidak terlewat, dan perangkat yang sudah dikeluarkan tidak ikut mendapat kunci.

Kunci percakapan diganti kalau ada anggota atau perangkat yang keluar, kalau kunci akun salah satu anggota berubah, setelah 100 pesan, atau setelah 7 hari. Anggota baru mendapat kunci mulai dari pesan berikutnya, jadi pesan sebelum ia masuk tetap tidak bisa dibukanya.

### Yang ikut dikunci

ID pesan, ID percakapan, jenis pesan, dan pesan yang ditujunya juga dikirim terbuka, karena server membutuhkannya. Keempatnya ditulis lagi di dalam bagian yang terkunci, dan penerima membandingkannya. Dengan begitu server tidak bisa memindahkan pesan ke chat lain, memutar ulang pesan lama sebagai pesan baru, atau mengubah pesan biasa menjadi perintah hapus.

Penerima juga memastikan pengirim yang disebut server adalah pemilik kunci percakapannya. Kunci milik orang lain hanya diterima dari perangkat sendiri.

Pesan dari server yang tidak terkunci tidak pernah ditampilkan sebagai pesan biasa. Yang boleh hanya catatan grup dan riwayat panggilan, karena keduanya memang ditulis server. Edit dan hapus hanya berlaku untuk pesan dari pengirim yang sama, dan itu diperiksa lagi di perangkat.

## Kalau kuncinya tidak sampai

Kunci selalu dikirim sebelum pesannya. Kalau tetap tidak ada, perangkat mencarinya berurutan: di kiriman yang menunggu di server, di cadangan, lalu dengan meminta ke perangkat pengirimnya dan ke perangkat sendiri yang lain. Selama menunggu, pesannya tampil sebagai "Pesan ini belum bisa dibuka", dan terbuka sendiri begitu kuncinya datang.

Permintaan dari orang lain hanya dijawab kalau orang itu memang mendapat kuncinya sejak awal, kunci akunnya masih sama, dan tidak lebih dari pesan yang dulu boleh dibacanya. Anggota baru jadi tidak bisa meminta riwayat lama.

## Mengganti atau menambah perangkat

**Lewat QR.** Perangkat baru menampilkan QR berisi kunci publik sementara. HP yang memindainya mengirim kunci akun, dikunci untuk perangkat itu saja. Server hanya meneruskan.

**Dengan kode pemulihan.** Untuk yang tidak lagi memegang perangkat lamanya.

**Tanpa keduanya.** Pengguna membuat kunci akun baru. Perangkat lamanya dikeluarkan, riwayat lama tidak bisa dibuka, dan teman chatnya melihat pemberitahuan bahwa kode keamanannya berubah.

## Cadangan

Setiap kunci percakapan yang diterima atau dibuat, disegel dengan kunci cadangan lalu dititipkan di server. Nama pengirim dan ID kuncinya ikut dikunci, jadi server tidak bisa menukar satu cadangan dengan yang lain. Pesannya sendiri memang sudah ada di server dalam keadaan terkunci. Perangkat baru yang memegang kunci akun jadi bisa mengambil keduanya dan membuka riwayat lama.

Harganya: siapa pun yang memegang kunci akun **dan** bisa membaca isi server, bisa membuka seluruh riwayat.

## Kode keamanan

Kunci akun seseorang dicatat saat pertama kali berbicara dengannya. Kalau berubah, semua chat dengannya, termasuk grup, menampilkan pemberitahuan sampai pengguna menekan "Mengerti". Pesan tetap bisa dikirim selama itu.

Untuk memastikan server tidak berbohong sejak awal, kedua orang bisa mencocokkan 60 angka yang ada di halaman info kontak. Angkanya dihitung dari kunci akun keduanya, jadi menambah perangkat tidak mengubahnya.

## File

Setiap foto, video, pesan suara, dan file dikunci dengan kunci acaknya sendiri sebelum diunggah. Kuncinya ada di dalam pesan yang mengirim file itu, jadi terlindungi seperti pesannya. Nama, jenis, dan gambar kecilnya juga hanya ada di sana.

File dikunci per potongan 64 KB, supaya video besar tidak perlu dimuat utuh ke memori. Pesannya juga membawa sidik jari (SHA-256) dari isi yang sudah terkunci. File yang diubah, dipotong, atau ditukar server jadi ketahuan, dan tidak disimpan di perangkat penerima.

Yang masih diketahui server hanya ukurannya. Foto profil dan foto grup tidak dikunci, karena harus bisa dilihat orang yang belum pernah berbicara dengan pemiliknya.

## Telepon

Suara dan gambar sudah dienkripsi WebRTC antara kedua perangkat. Yang perlu dijaga adalah perkenalannya. Sinyal untuk menyambung berisi sidik jari kunci suara dan gambarnya. Kalau server bisa menggantinya, server bisa menyelipkan diri di tengah.

Karena itu setiap sinyal dikunci dengan kunci percakapan, sama seperti pesan. ID percakapan, ID panggilan, dan nomor urutnya ikut dikunci. Penerima hanya menerima nomor yang terus naik, jadi sinyal lama tidak bisa diputar ulang, dan sinyal dari panggilan lain tidak berlaku. Panggilan baru dianggap tersambung setelah ada sinyal yang benar-benar bisa dibuka.

Server tetap tahu siapa menelepon siapa, kapan, berapa lama, dan apakah itu panggilan video. Riwayat panggilan memang ditulis oleh server, jadi tidak dikunci.
