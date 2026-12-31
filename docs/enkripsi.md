# Rancangan enkripsi end-to-end

Dokumen ini menjelaskan cara Chatara mengunci pesan, apa yang dilindungi, dan apa yang tidak. Ditulis untuk yang mengerjakan kodenya dan untuk peninjau. Yang sudah jadi dan yang belum bisa dilihat di [README, Tahap 6](../README.md#tahap-6-enkripsi-end-to-end).

> **Belum ditinjau ahli kriptografi.** Sampai itu dilakukan, jangan mengandalkannya untuk hal yang berisiko.

## Yang ingin dicapai

- Server, database, cadangan database, dan penyimpanan file tidak pernah memegang isi pesan, isi file, atau kunci pembukanya.
- Server yang jahat tidak bisa menyisipkan perangkat ke akun yang sudah dikenal, dan tidak bisa mengubah atau memalsukan pesan tanpa ketahuan.
- Kunci yang bocor hari ini tidak membuka pesan yang dikirim setelah kuncinya diganti.
- Perangkat baru tetap bisa membaca riwayat lama, dengan izin pemiliknya.

## Yang tidak dilindungi

- **Siapa, kapan, dan berapa banyak.** Server tetap tahu siapa berbicara dengan siapa, kapan, jenis pesannya, ukuran kasarnya, dan kabar terkirim atau dibaca.
- **Profil dan grup.** Nama, foto profil, judul grup, dan daftar anggota disimpan server tanpa enkripsi. Server yang jahat bisa menambah anggota ke grup, tetapi tidak diam-diam, lihat [Siapa yang ada di percakapan](#siapa-yang-ada-di-percakapan).
- **Nama orang.** Server bisa mengganti nama siapa pun, contohnya menampilkan orang lain sebagai "Budi". Yang terikat ke orangnya adalah [kode keamanan](#kode-keamanan), bukan namanya.
- **Kunci yang baru pertama kali terlihat.** Kunci akun orang lain didapat dari server saat pertama kali berbicara dengannya, dan sekali lagi di setiap perangkat baru. Kalau server berbohong tepat saat itu, satu-satunya cara mengetahuinya adalah mencocokkan kode keamanan. Catatan kunci yang sudah dikenal belum ikut dipindahkan ke perangkat baru.
- **Percakapan yang baru pertama kali terlihat.** Kalau belum ada di perangkat, urutan pesan, siapa anggotanya, dan siapa saja mantan anggotanya masih menurut server. Kecuali grup yang dibuat di perangkat itu sendiri.
- **Pesan yang tidak disampaikan.** Server bisa menahan pesan, atau mengirimkannya dalam keadaan kosong. Yang kosong tampil sebagai "Isi pesan ini tidak tersedia", bukan sebagai pesan yang dihapus pengirimnya. Yang tidak bisa dilakukan server adalah mengganti isinya, atau menghapus pesan yang sudah sampai di perangkat.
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

### Siapa yang ada di percakapan

Daftar anggota datang dari server, jadi perangkat punya aturannya sendiri:

- Pengirim tidak mau mengunci pesan untuk orang yang tidak terlihat di daftar anggotanya.
- Chat berdua selalu berisi dua orang yang sama sejak pertama dibuka. Orang ketiga atau orang pengganti ditolak.
- Grup baru dicatat di perangkat pembuatnya sebelum server diminta membuatnya. Yang diakui hanya orang yang dipilih di layar.
- Setiap anggota baru di grup harus punya catatan "Ani menambahkan Budi" yang benar-benar tersimpan di dalam chat, dengan semua nama disebut. Yang muncul tanpa catatan diberitahukan di layar chat, juga kalau setelah itu ia sudah pergi lagi. Sampai pengguna menekan "Mengerti", pesan orang itu tidak dibuka. Selama ia masih di grup, pesan pengguna ke grup itu juga ditahan.
- Pesan hanya dibuka kalau catatan di chat mengatakan pengirimnya anggota. Yang sudah keluar hanya diakui untuk pesan sebelum ia keluar.
- Daftar anggota dari server hanya bisa mengurangi siapa yang diakui, tidak pernah menambah. Yang hilang dari daftar langsung berhenti menerima kunci. Kalau ia muncul lagi, masuknya harus tercatat seperti orang baru. Daftar yang lebih lama daripada pesan terakhir di perangkat tidak dipakai.
- Catatan grup tidak bisa diedit atau dihapus siapa pun, termasuk oleh orang yang namanya ada di sana.
- Pesan baru selalu ditaruh di akhir chat. Server tidak bisa menyisipkannya di antara pesan yang sudah ada. Akibatnya, pesan yang terkirim tepat sebelum pengirimnya dikeluarkan lalu dimasukkan lagi bisa tampil "Gagal terkirim", walau sebenarnya sampai.

Catatan grup ditulis server, jadi server yang jahat tetap bisa memalsukannya. Yang dijamin hanyalah penambahan itu selalu terlihat. Server juga bisa menahan catatan keluarnya seseorang. Orang itu tidak lagi menerima kunci, tetapi pesan yang ditulisnya setelah itu masih bisa tampil terbuka.

### Kapan kuncinya diganti

Kunci percakapan diganti kalau ada anggota atau perangkat yang keluar, kalau kunci akun salah satu anggota berubah, setelah 100 pesan, atau setelah 7 hari. Anggota baru mendapat kunci mulai dari pesan berikutnya, jadi pesan sebelum ia masuk tetap tidak bisa dibukanya.

### Yang ikut dikunci

ID pesan, ID percakapan, jenis pesan, dan pesan yang ditujunya juga dikirim terbuka, karena server membutuhkannya. Keempatnya ditulis lagi di dalam bagian yang terkunci, dan penerima membandingkannya. Dengan begitu server tidak bisa memindahkan pesan ke chat lain, atau mengubah pesan biasa menjadi perintah hapus.

ID pesan juga memuat waktu pesan itu ditulis. Dari sini penerima mengetahui tiga hal:

- **Pesan lama yang diputar ulang.** ID yang sudah ada di perangkat diabaikan. Kalau belum ada, contohnya karena dulu ditahan server, pesannya tampil dengan keterangan "Ditulis kemarin, 09.15" di sebelah jam dari server.
- **Urutan edit.** Yang berlaku adalah edit yang terakhir ditulis, bukan yang terakhir dikirim server. Hasil edit yang lama tidak bisa dihidupkan lagi.
- **File milik pesan mana.** ID file sama dengan ID pesannya, jadi satu pesan tidak bisa menunjuk file dari pesan lain.

Penerima juga memastikan pengirim yang disebut server adalah pemilik kunci percakapannya. Kunci milik orang lain hanya diterima dari perangkat sendiri.

Setiap kunci percakapan dicatat bersama kunci akun pengirimnya saat itu. Kalau pengirimnya kemudian mengganti kunci akun, pesan yang masih memakai kunci lamanya ditandai "Kunci lama". Biasanya itu memang pesan lama, tetapi bisa juga dari orang yang memegang HP lamanya. Perintah hapus dengan kunci lama diabaikan, karena tidak ada tempat untuk menandainya.

Semua yang datang dari server diperiksa bentuknya sebelum disimpan, dan yang tidak cocok diabaikan. Daftar perangkat yang memuat orang, perangkat, atau kunci yang sama dua kali juga ditolak.

Pesan dari server yang tidak terkunci tidak pernah ditampilkan sebagai pesan biasa. Yang boleh hanya catatan grup dan riwayat panggilan, karena keduanya memang ditulis server. Edit dan hapus hanya berlaku untuk pesan dari pengirim yang sama, dan itu diperiksa lagi di perangkat.

## Kalau kuncinya tidak sampai

Kunci selalu dikirim sebelum pesannya. Kalau tetap tidak ada, perangkat mencarinya berurutan: di kiriman yang menunggu di server, di cadangan, lalu dengan meminta ke perangkat pengirimnya dan ke perangkat sendiri yang lain. Selama menunggu, pesannya tampil sebagai "Pesan ini belum bisa dibuka", dan terbuka sendiri begitu kuncinya datang.

Kalau yang rusak justru sesi Olm-nya, kiriman berikutnya ke perangkat itu memulai sesi baru. Sesi lama tetap disimpan, supaya satu kiriman rusak tidak bisa memutus yang masih baik.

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

Yang masih diketahui server hanya ukurannya. Foto profil dan foto grup tidak dikunci, karena harus bisa dilihat orang yang belum pernah berbicara dengan pemiliknya. Karena isinya ditentukan server, keduanya disimpan terpisah dari file di dalam pesan, dan tidak bisa menimpanya.

## Telepon

Suara dan gambar sudah dienkripsi WebRTC antara kedua perangkat. Yang perlu dijaga adalah perkenalannya. Sinyal untuk menyambung berisi sidik jari kunci suara dan gambarnya. Kalau server bisa menggantinya, server bisa menyelipkan diri di tengah.

Karena itu setiap sinyal dikunci dengan kunci percakapan, sama seperti pesan. ID percakapan, ID panggilan, dan nomor urutnya ikut dikunci. Penerima hanya menerima nomor yang terus naik, jadi sinyal lama tidak bisa diputar ulang, dan sinyal dari panggilan lain tidak berlaku. Panggilan baru dianggap tersambung setelah ada sinyal yang benar-benar bisa dibuka. Sinyal hanya berlaku di chat berdua, dan yang memakai kunci akun lama ditolak.

Server tetap tahu siapa menelepon siapa, kapan, berapa lama, dan apakah itu panggilan video. Riwayat panggilan memang ditulis oleh server, jadi tidak dikunci.
