# Catatan keputusan

Yang terbaru di atas. Setiap catatan menjawab dua hal: apa yang dipilih, dan kenapa.

## 31 Desember 2026: Server produksi dan rilis

- **Satu VPS dengan Docker Compose, tanpa layanan khusus satu penyedia.** Cukup untuk pengguna sebanyak ini, dan bisa dipindah kapan saja. Risikonya satu mesin yang mati berarti Chatara mati, sampai dipulihkan di mesin lain.
- **File dan cadangan disimpan di luar VPS, di dua bucket S3 yang terpisah.** VPS yang hilang jadi tidak membawa data apa pun, dan kunci untuk file tidak bisa menjangkau cadangannya.
- **Cadangannya dikirim setiap menit dengan pgBackRest, bukan hanya sekali sehari.** Token refresh berganti setiap dipakai. Kalau yang dipulihkan salinan kemarin, hampir semua perangkat dikeluarkan dan data di dalamnya terhapus.
- **Setelah memulihkan, 100 nomor pesan berikutnya dilewati di setiap chat yang masih aktif.** Perangkat bisa sudah menerima pesan yang tidak sempat dicadangkan, dan pesan baru dengan nomor yang sama dikira sudah pernah diterima. Nomornya diisi perintah hapus tanpa isi, karena aplikasi menolak nomor yang bolong: itu yang menjaganya dari server yang menyembunyikan pesan.
- **Kunci sekali pakai dibuang setelah memulihkan.** Sebagian mungkin sudah pernah diberikan. Perangkatnya mengisi yang baru sendiri.
- **Cadangannya diuji otomatis setiap minggu, dan hasilnya selalu dikabarkan.** Cadangan yang tidak pernah dicoba belum tentu bisa dipakai, dan diam tidak boleh berarti baik-baik saja.
- **Kabar kesalahan hanya memuat jenis dan tempatnya.** Kabarnya lewat layanan orang lain, dan pesan kesalahan dari database memuat isi permintaannya, termasuk nomor HP. Dari log server, bagian itu juga dibuang.
- **Catatan TURN tidak disimpan sama sekali**, karena isinya alamat IP penelepon.
- **Rilis diambil dari halaman Releases di GitHub, dan yang mengeceknya server.** Tidak perlu tempat sendiri untuk menyimpan berkas besar, dan HP pengguna tidak perlu menghubungi GitHub hanya untuk tahu ada versi baru.
- **APK hanya dibuat dari tag, dan ditolak kalau tanda tangannya kunci percobaan.** Aplikasi yang terpasang dengan kunci yang salah tidak akan pernah bisa diperbarui.
- **Nomor versi Android dihitung dari nomor versinya**, jadi tidak ada angka kedua yang bisa lupa dinaikkan.
- **Halaman privasi dan syarat ada di versi web, dan aplikasi lain membukanya di browser.** Isinya jadi hanya ada di satu tempat, dan bisa dibaca sebelum mendaftar.

## 31 Desember 2026: Hapus akun

- **Data dirinya dihapus, barisnya tetap ada tanpa isi.** Nomor, nama, info, foto, kunci akun, cadangan kunci, dan daftar blokirnya hilang dari server. Kalau barisnya ikut dihapus, pesan yang sudah diterima temannya kehilangan pengirim, padahal pesan itu juga milik temannya.
- **Langsung dihapus, tanpa masa tunggu.** Masa tunggu berarti datanya masih disimpan setelah diminta hilang. Gantinya, pengguna harus menulis nomornya sendiri sebelum tombolnya bekerja.
- **Nomornya langsung bisa mendaftar lagi, sebagai orang baru.** Nomor HP bisa berpindah pemilik, jadi pemilik berikutnya tidak boleh menerima chat atau grup lama.
- **Keluar dari grup dengan catatan biasa.** Anggota lain melihatnya, kunci grup diganti, dan admin baru dipilih, semua lewat cara yang sudah ada.
- **Chat berdua tetap terbaca oleh lawan bicaranya, dengan nama "Akun dihapus".** Pesan dan telepon baru ditolak. Chatnya hilang dari server setelah semua anggotanya menghapus akun.
- **Akunnya dikunci sebelum percakapannya.** Tanpa urutan itu, orang yang dimasukkan ke grup tepat saat menghapus akun tertinggal di sana sebagai anggota. Dua orang yang menghapus akun bersamaan juga meninggalkan chat yang tidak bisa dibuka siapa pun.
- **Kunci publik perangkatnya tetap disimpan.** Tanpa itu, teman yang sedang offline tidak bisa membuka pesan terakhirnya. Kunci publik tidak bisa dipakai membaca apa pun.
- **Laporan tentangnya tetap ada, dan ia tetap bisa dilaporkan.** Kalau tidak, menghapus akun menjadi cara menghindari laporan.

## 31 Desember 2026: Perbaikan dari tinjauan keamanan

Kodenya ditinjau dengan menganggap server sepenuhnya jahat. Kriptografinya tidak bermasalah. Celahnya ada di sekitarnya: aplikasi masih terlalu percaya pada daftar anggota, urutan, dan ID dari server.

- **Chat berdua dipatok pada dua orang yang sama.** Tidak ada alasan jujur untuk mengubahnya, jadi yang berbeda langsung ditolak tanpa bertanya ke pengguna.
- **Anggota grup diakui dari catatan yang tersimpan di chat, bukan dari daftar kiriman server.** Dua percobaan pertama masih melihat daftar itu, dan ternyata bisa diakali dengan catatan yang tidak pernah tampil, atau dengan memasang orang hanya sekejap. Sekarang yang dihitung sama persis dengan yang bisa dibaca pengguna.
- **Daftar dari server hanya boleh mengurangi siapa yang diakui.** Kalau catatan keluarnya ditahan server, orang yang sudah dikeluarkan tidak boleh tetap menerima kunci. Kalau ia muncul lagi tanpa catatan, ia dianggap orang asing.
- **Grup baru dicatat di perangkat sebelum diminta ke server.** Aplikasinya sudah tahu siapa yang dipilih, jadi tidak perlu percaya pada jawaban server. Mencatatnya di memori saja tidak cukup, karena hilang saat halamannya dimuat ulang.
- **Kalau ada anggota tanpa catatan, pesan ke grup itu menunggu persetujuan pengguna.** Pemberitahuan saja tidak cukup, karena baru dibaca setelah pesannya terkirim. Menolak orangnya selamanya juga tidak bisa, karena satu catatan yang hilang membuat grupnya macet.
- **Orang yang kembali ke grup melihat pemberitahuan untuk anggota yang masuk selama ia pergi.** Perangkatnya memang tidak punya catatannya. Mengesahkan semuanya otomatis lebih rapi, tetapi membuka jalan bagi server untuk menyelipkan orang. Harganya satu ketukan sebelum bisa menulis lagi.
- **Kunci perangkat harus unik di server.** Kalau tidak, seseorang bisa mendaftarkan kunci milik orang lain, dan pengirim yang melihat kunci ganda menolak mengirim ke keduanya.
- **Percakapan yang gagal dikirim tidak menahan yang lain.** Sebelumnya satu chat yang bermasalah menghentikan seluruh antrean.
- **Pesan yang sudah tersimpan tidak pernah diganti oleh server.** Edit dan hapus selalu datang sebagai pesan tersendiri yang terkunci, jadi tidak ada alasan lain untuk menimpanya.
- **Waktu dan urutan diambil dari ID pesan, yang ikut dikunci**, bukan dari kolom tambahan. ID-nya memang sudah memuat waktu.
- **Pesan dengan kunci akun lama tetap dibuka, dengan tanda "Kunci lama".** Kalau ditolak, riwayat chat dengan teman yang ganti HP ikut hilang. Untuk sinyal telepon tidak ada riwayat yang perlu dijaga, jadi ditolak.
- **ID file sama dengan ID pesannya, dan foto profil disimpan terpisah.** Dua hal ini menutup semua cara menukar file, jadi file tidak perlu diperiksa ulang setiap kali dibuka.
- **Ini belum menggantikan tinjauan orang yang paham kriptografi.** Batasnya di [rancangan enkripsi](enkripsi.md#yang-tidak-dilindungi) tetap berlaku.

## 31 Desember 2026: Sinyal telepon terkunci dan kode keamanan

- **Sinyal memakai kunci percakapan yang sudah ada**, bukan sesi tersendiri antara dua perangkat. Cara membagikan, mengganti, dan memeriksa kuncinya sudah dipakai semua pesan, jadi tidak ada cara kedua yang juga harus benar.
- **Setiap sinyal bernomor, dan nomornya ikut dikunci.** Server tidak bisa memutar ulang sinyal lama atau memindahkannya ke panggilan lain.
- **Kode keamanan dihitung dari kunci akun, bukan kunci perangkat.** Menambah HP atau laptop tidak mengubahnya. Kalau berubah setiap kali, orang terbiasa mengabaikannya.
- **Kode yang berubah hanya diberitahukan, tidak menahan pesan.** Hampir selalu penyebabnya orang yang ganti HP tanpa kode pemulihan. Pemberitahuannya tetap ada sampai ditekan "Mengerti".
- **Kodenya dicocokkan dengan dibaca, belum dengan QR.** 60 angka sudah cukup untuk memeriksa, dan QR hanya mempercepatnya.

## 31 Desember 2026: File terkunci

- **Satu kunci acak untuk setiap file, dibawa pesannya.** File tidak perlu dikunci ulang untuk setiap penerima, dan yang bisa membuka pesannya pasti bisa membuka filenya. Kalau pesannya dihapus, kuncinya ikut hilang.
- **Kuncinya dibuat saat file mulai dikirim, dan disimpan di antrean.** Unggahan yang terputus diulang dengan kunci yang sama, jadi hasilnya sama persis dan yang sudah sampai tidak perlu diunggah lagi.
- **Dikunci dengan berkas sementara di Android**, bukan di memori. Video 100 MB tidak membuat HP kehabisan memori, dan berkasnya dihapus begitu terkirim.
- **Batas 100 MB dihitung dari isi aslinya.** Server mengizinkan sedikit lebih besar, karena setiap potongan mendapat tambahan 16 byte.
- **Foto profil dan foto grup tetap terbuka**, sama seperti nama dan judulnya.

## 31 Desember 2026: Pesan terkunci

- **Satu cara untuk chat berdua dan grup.** Pesan dikunci sekali dengan kunci percakapan, dan kuncinya yang dibagikan ke setiap perangkat. Mengunci ulang untuk setiap perangkat lebih aman sedikit di chat berdua, tetapi berarti dua cara yang harus sama-sama benar.
- **Server menolak pesan yang daftar perangkatnya sudah lama**, bukan pengirim yang menebak kapan harus mengambil daftar baru. Perangkat yang baru masuk jadi tidak pernah terlewat, dan daftarnya cukup diambil sekali.
- **Isi pesan disimpan terbuka di perangkat.** Mencari, membalas, dan menampilkan daftar chat jadi tidak perlu membuka kunci berulang kali. Yang menjaganya kunci layar dan sistem operasi, sama seperti sebelumnya.
- **Pesan yang belum bisa dibuka tetap ditampilkan**, bukan disembunyikan. Kalau disembunyikan, yang membaca mengira tidak ada yang terlewat.
- **Cadangan jalan terus di belakang, bukan dinyalakan pengguna.** Yang dititipkan hanya kunci percakapan, karena pesannya memang sudah ada di server. Tanpa ini, perangkat baru selalu mulai dari kosong.
- **Server tidak menyimpan catatan yang bisa membuktikan isi pesan.** Akibatnya laporan pelanggaran harus membawa sendiri pesan yang dipilih pelapor.
- **Pesan sebelum tahap ini tidak ikut dikunci.** Belum ada pengguna sungguhan, jadi tidak dibuatkan jalan pindah. Di perangkat baru, pesan lama itu tampil sebagai belum bisa dibuka.

## 31 Desember 2026: Kunci per perangkat

- **Satu kunci akun di semua perangkat, bukan persetujuan antar perangkat.** Perangkat yang memegangnya bisa mendaftarkan dirinya sendiri, jadi perangkat baru tidak perlu menunggu yang lama sedang menyala. Server tidak bisa menambah perangkat, karena tidak punya kuncinya.
- **Kode pemulihan 32 huruf, bukan PIN.** PIN mudah diingat, tetapi juga mudah ditebak oleh siapa pun yang memegang isi server. Hurufnya tanpa I, L, O, dan U, supaya tidak salah baca saat disalin dari kertas.
- **QR juga membawa kunci publik layar yang belum masuk.** Kuncinya tidak lewat server, jadi server tidak bisa menyelipkan kunci akun buatannya sendiri ke perangkat baru.
- **Yang kehilangan semuanya bisa mulai dari awal**, dengan nomor yang sama. Chat lamanya tidak bisa dibuka lagi. Itu akibat wajar dari server yang memang tidak bisa membacanya, dan jauh lebih baik daripada akunnya terkunci selamanya.
- **Perangkat yang belum punya kunci tidak bisa membuka chat sama sekali.** Kalau dibiarkan masuk, yang terlihat hanya deretan pesan terkunci.

## 31 Desember 2026: Pustaka enkripsi

- **vodozemac terbukti jalan di Android, web, dan desktop**, dan ketiganya bisa saling membuka pesan. Mengunci atau membuka satu pesan butuh kurang dari 1 milidetik, juga di emulator.
- **Penghubungnya ditulis sendiri**, di `packages/crypto`. Pembungkus siap pakai di npm ada, tetapi sedikit pemakainya dan tidak ada yang mencakup Android sekaligus web. Yang ditulis sendiri hanya jembatannya, tidak ada kriptografi baru.
- **Satu fungsi untuk semua platform:** perintah masuk sebagai JSON, jawabannya juga JSON. Android dan web jadi memakai kode TypeScript yang sama persis, dan jembatannya cukup beberapa baris.
- **Pustakanya tidak menyimpan apa pun.** Kunci dikembalikan dalam keadaan tersegel, dan aplikasinya yang menyimpan. Beberapa tab browser jadi bisa bergantian memakainya tanpa keadaan yang berbeda-beda di memori.
- **Hasil build ikut disimpan di repo**, supaya yang mengerjakan bagian lain tidak perlu memasang Rust. Dibuat di dalam Docker dengan versi alat yang dikunci, lalu CI membuatnya ulang dan memastikan isinya sama persis. Jadi siapa pun bisa membuktikan berkas itu berasal dari kode di repo ini.
- **Aturan halaman desktop kini mengizinkan WebAssembly** (`wasm-unsafe-eval`). `eval` dan skrip sisipan tetap ditolak.

## 31 Desember 2026: Telepon dan video call

- **WebRTC langsung antara dua perangkat**, tanpa server media. Untuk dua orang, server media hanya menambah biaya dan jeda. Baru dibutuhkan kalau nanti ada panggilan grup.
- **Sinyalnya lewat Socket.IO yang sudah ada.** Server hanya meneruskan isinya tanpa membacanya, jadi tidak perlu diubah saat Tahap 6 mengenkripsinya.
- **Alamat jaringan baru dikirim setelah diangkat.** Tersambungnya jadi sedikit lebih lama, tetapi orang asing tidak bisa mengetahui alamat IP seseorang hanya dengan meneleponnya.
- **Semua perangkat berdering, dan yang pertama mengangkat yang dipakai.** Dijaga dengan satu perintah `UPDATE` di database, jadi dua perangkat yang mengangkat bersamaan tidak mungkin sama-sama berhasil.
- **Riwayat adalah pesan biasa berjenis `call`**, ditulis server begitu panggilannya selesai. Sinkron, tersedia saat offline, dan angka belum dibaca langsung ikut jalan, tanpa halaman atau alamat API tambahan. Yang dihitung belum dibaca hanya yang tak terjawab.
- **Kalau orangnya sedang di panggilan lain**, penelepon diberi tahu, dan yang ditelepon mendapat catatan tak terjawab. Belum ada panggilan tunggu.
- **Tempat untuk gambar disiapkan sejak awal, juga di telepon suara.** Kamera jadi bisa dinyalakan di tengah panggilan tanpa menyambung ulang. Kalau dimatikan, kameranya benar-benar berhenti, tidak hanya mengirim gambar hitam.
- **Hanya penelepon yang membuat tawaran sambungan**, termasuk saat jaringannya berganti. Kalau keduanya boleh, tawarannya bisa bertabrakan.
- **Panggilan berakhir kalau salah satu perangkat hilang dari server selama 30 detik.** Suaranya sendiri tidak lewat server, jadi putus sebentar tidak terasa.
- **Server TURN memakai coturn**, dengan izin sementara yang dibuat server dan berlaku 12 jam. Kata sandi tetap akan bocor lewat aplikasinya. Server STUN milik Google tidak dipakai, karena coturn sudah melakukan hal yang sama tanpa membagikan alamat pengguna ke pihak lain.
- **Panggilan masuk di web dan desktop berupa kartu kecil**, bukan layar penuh, dan tidak merebut fokus. Yang sedang mengetik jadi tidak mengangkatnya tanpa sengaja.
- **Nada dering di web dan desktop dibuat dari kode**, jadi tidak ada file suara yang perlu dicek lisensinya. Di Android dipakai nada dering pilihan pemiliknya.
- **Di Android dipakai `react-native-webrtc`**, dengan bentuk yang sama seperti WebRTC di browser. Logika panggilannya jadi cukup satu, di `client-core`.
- **Dering dan layar kunci ditulis sendiri dalam Kotlin**, di `apps/mobile/modules/calls`. `expo-notifications` tidak bisa menampilkan notifikasi telepon milik Android, layar penuh, atau bunyi yang berulang. Pustaka yang bisa kebanyakan mendaftarkan diri sebagai aplikasi telepon, sehingga butuh izin tambahan dan aturan yang jauh lebih banyak.
- **Menolak dari notifikasi tidak membuka aplikasinya.** Kabarnya dikirim sebentar di latar belakang, juga saat aplikasinya sudah ditutup.
- **Di HP yang terkunci hanya layar panggilannya yang terlihat.** Mengangkat tidak perlu membuka kunci, tetapi chat di baliknya tidak pernah tampil, dan setelah selesai HP-nya kembali terkunci.
- **Panggilan tetap berdering walau sambungan ke server putus sebentar.** HP yang baru dibangunkan selalu terputus dulu. Deringnya baru hilang kalau setelah tersambung lagi server tidak mengabarkannya.
- **Kamera mati selama aplikasinya tidak terlihat**, karena Android memang menghentikannya. Suaranya tetap jalan.

## 30 Desember 2026: Aplikasi desktop

- **Halaman webnya ikut di dalam aplikasi**, bukan dibuka dari server. Aplikasinya tetap terbuka saat offline, dan server yang dibobol tidak bisa menyisipkan skrip ke dalamnya. Ini penting nanti untuk enkripsi end-to-end.
- **Halamannya memakai alamat sendiri, `app://chatara`**, dan permintaan API diteruskan oleh aplikasinya. Server jadi tidak perlu mengizinkan alamat asal lain.
- **Token refresh disimpan di berkas yang dienkripsi sistem operasi**, seperti di mobile, karena cookie tidak berlaku untuk alamat itu. Di Linux yang tidak punya penyimpanan kunci, token hanya diingat selama aplikasinya terbuka.
- **Notifikasi dibuat aplikasinya sendiri** dari pesan yang masuk lewat socket. Push seperti di browser butuh layanan Google yang tidak ada di Electron. Karena itu menutup jendela tidak menghentikan aplikasinya. Kalau benar-benar keluar, notifikasinya berhenti. Pesan yang datang selama komputer tidur atau offline hanya menambah angka di ikon.
- **Pembaruan lewat GitHub Releases** dengan `electron-updater`: gratis, dan repo-nya memang sudah publik. Diunduh diam-diam, tetapi dipasang setelah pemakainya setuju atau saat aplikasinya ditutup.
- **Tanpa tanda tangan digital untuk sekarang**, karena berbayar tiap tahun. Akibatnya muncul peringatan saat pertama dipasang, dan macOS menolak memperbarui otomatis.
- **Electron dikunci ke satu versi pasti**, karena `electron-builder` tidak menerima rentang versi.

## 30 Desember 2026: Blokir dan laporkan

- **Pesan dari yang diblokir ditolak server**, bukan disimpan diam-diam. Pengirimnya melihat "Gagal terkirim" tanpa diberi tahu alasannya. Menyimpannya diam-diam lebih halus, tetapi server jadi menumpuk pesan yang tidak akan pernah dibaca, dan nomor urutnya harus berbeda untuk setiap orang.
- **Berlaku dua arah.** Yang memblokir juga harus membukanya dulu sebelum mengirim, jadi tidak bisa berbicara sepihak.
- **Edit dan hapus ikut ditolak.** Pesan lama tidak bisa diganti menjadi pesan baru yang mengganggu, dan yang dilaporkan tidak bisa menghapus buktinya.
- **Grup tidak ikut diblokir.** Pesan di grup yang diikuti bersama tetap terlihat, karena percakapannya jadi sulit dipahami kalau sebagian hilang. Yang dicegah adalah saling memasukkan ke grup. Kalau beberapa orang ditambahkan sekaligus, yang memblokir dilewati tanpa penjelasan.
- **Nama dan foto profil tetap terlihat** oleh yang diblokir, karena keduanya memang bisa dilihat siapa saja yang tahu nomornya. Centang dibaca untuk pesan yang terkirim sebelum diblokir juga tetap berubah.
- **Tidak ada halaman daftar yang diblokir.** Chatnya tetap ada di daftar chat, dan tombol "Buka blokir" menggantikan kotak tulisnya.
- **Melapor cukup memilih alasan.** Laporannya hanya berisi siapa, melaporkan siapa, dan kenapa. Belum ada halaman untuk membacanya, jadi dilihat langsung di database. Setelah isi pesan dienkripsi, server tidak bisa lagi memeriksa pesannya sendiri, jadi laporan perlu membawa pesan yang dipilih pelapor.

## 30 Desember 2026: Balas, edit, dan hapus

- **Edit dan hapus disimpan sebagai pesan baru**, lalu diterapkan setiap kali pesannya dibaca dari perangkat. Pesan aslinya tidak ditimpa, jadi hasilnya selalu sama walau kabarnya datang tidak berurutan atau baru sebagian. Cara ini juga tidak perlu diubah saat isi pesan nanti dienkripsi.
- **Hapus benar-benar mengosongkan isinya**, bukan hanya menyembunyikan. Server mengosongkan pesan itu beserta semua editannya dan menghapus filenya. Setiap perangkat melakukan hal yang sama begitu menerima kabarnya. Yang tersisa hanya tulisan "Pesan ini dihapus".
- **Tidak ada batas waktu.** Salah kirim sering baru disadari belakangan. Pesan yang pernah diedit selalu ditandai "Diedit", jadi tidak bisa diam-diam diganti.
- **Hanya teks yang bisa diedit.** Foto dan file cukup dihapus lalu dikirim lagi.
- **Balasan hanya menyimpan ID pesan yang dibalas**, bukan salinannya. Kutipannya selalu mengikuti editan terakhir dan ikut hilang kalau pesannya dihapus. Anggota baru juga tidak mendapat bocoran pesan sebelum ia bergabung. Akibatnya, di perangkat yang belum memuat pesan itu tertulis "Pesan lama".
- **Editan dari pesan lama dikirim ke anggota baru tanpa isinya.** Nomor urutnya tetap ada, supaya sinkronnya tidak menganggap ada pesan yang hilang.
- **Yang belum terkirim tidak bisa dibalas, diedit, atau dihapus dengan cara ini.** Server belum mengenal pesannya.
- **Edit dan hapus tidak memicu notifikasi** dan tidak dihitung sebagai pesan yang belum dibaca.
- **Di Android, tekan lama membuka pilihannya**, jadi teks di dalam balon tidak bisa lagi dipilih sebagian. Gantinya tombol "Salin", memakai `expo-clipboard`.

## 30 Desember 2026: Online, terakhir dilihat, dan sedang mengetik

- **Online berarti Chatara sedang terlihat di layar**, di salah satu perangkatnya. Tersambung saja tidak cukup, karena tab di latar belakang tetap tersambung.
- **Statusnya hanya terlihat oleh orang yang pernah dibalas.** Kalau tidak, siapa saja yang tahu nomor seseorang bisa memulai chat lalu mengintai jam berapa ia bangun dan tidur.
- **Satu tombol untuk ketiganya, dan berlaku dua arah.** Yang menyembunyikan statusnya juga tidak melihat status orang lain. Aturan ini dijalankan di server, jadi aplikasi yang diubah pun tidak bisa mengakalinya.
- **Aplikasi hanya melihat status satu orang, yaitu yang chatnya sedang terbuka.** Kalau setiap perubahan disiarkan ke semua teman chat, orang dengan ratusan teman memicu ratusan kabar setiap membuka HP.
- **Terakhir dilihat disimpan di Redis selama 30 hari**, bukan di PostgreSQL, karena berubah terus dan tidak apa-apa kalau hilang.
- **Statusnya kosong selama perangkat sendiri terputus.** "Online" dari sepuluh menit lalu lebih menyesatkan daripada tidak ada. Sambungan yang mati tanpa ketahuan baru disadari setelah paling lama 45 detik.
- **"Sedang mengetik" dikirim paling sering setiap 3 detik dan hilang sendiri setelah 7 detik**, jadi tidak perlu kabar "berhenti mengetik" yang bisa hilang di jalan. Pesan yang datang langsung menghapusnya.

## 30 Desember 2026: Centang dan pesan belum dibaca

- **Yang dicatat hanya satu nomor per anggota**, bukan status setiap pesan: "sudah sampai hingga 42" dan "sudah dibaca hingga 42". Grup 256 orang dengan ribuan pesan tetap hanya punya 256 baris.
- **Di grup, centang berubah setelah semua anggota menerima atau membaca.** Yang sudah keluar tidak ditunggu, dan anggota baru dianggap sudah membaca pesan sebelum ia bergabung.
- **Kabarnya hanya dikirim ke pengirim pesan itu.** Kalau ke semua anggota, satu pesan di grup 50 orang menghasilkan sekitar 5.000 kabar.
- **Kabar ditampung 250 milidetik sebelum dikirim.** Beberapa pesan di grup yang ramai cukup dikabarkan sekali, dan pesan yang langsung dibaca tidak dikabarkan "sampai" lebih dulu. Tanpa ini, server di laptop yang memakai baterai kewalahan: pesan yang biasanya sampai dalam 30 milidetik menjadi hampir satu detik.
- **Kabar yang datang beruntun disimpan sekaligus setiap 100 milidetik.** Saat disimpan satu per satu, pesan yang dikirim dari emulator ke grup 50 orang tertahan beberapa detik di "Menunggu".
- **"Dibaca" berarti chatnya sedang terlihat di layar.** Tab di latar belakang, HP terkunci, atau info grup yang menutupi chat tidak dihitung.
- **"Sampai" berarti pesannya sudah tersimpan di salah satu perangkatnya.** Notifikasi yang muncul saat aplikasi ditutup belum dihitung, karena pesannya baru diambil ketika aplikasi dibuka.
- **Bacaan dicatat di perangkat dulu.** Angka belum dibaca langsung hilang walau offline. Server diberi tahu saat tersambung lagi, dengan membandingkan nomor di kedua sisi, jadi kabar yang hilang di jalan tidak perlu disimpan khusus.
- **Centang dibaca memakai latar Kunyit dengan tulisan Malam.** Centang kuning di atas putih terlalu pucat untuk dibaca.
- **Pembaca layar membacakan "Terkirim", "Sampai", atau "Dibaca"**, jadi statusnya tidak hanya lewat warna.

Diukur dengan grup 50 anggota yang semuanya langsung membaca, di laptop yang memakai baterai: dengan 10 pesan per detik, setiap pesan sampai dalam 33 milidetik, dibanding 31 tanpa centang. Untuk 248 pesan, penampungan menurunkan jumlah kabar dari 23.312 menjadi 3.360.

## 30 Desember 2026: Foto profil dan foto grup

- **Memakai jalur file yang sama dengan foto di chat.** `avatar_key` berisi ID di tabel `files`, dan database menolak kalau filenya tidak ada. Foto yang sudah diganti langsung tidak bisa dibuka, lalu isinya dihapus oleh pembersihan rutin yang melewati file berumur kurang dari 7 hari.
- **Selalu persegi, 512 piksel, dan maksimal 1 MB.** Fotonya diunduh sendiri oleh semua yang melihatnya, jadi server menolak yang besar. Hasilnya biasanya di bawah 60 KB.
- **Dipotong di layar potong bawaan di Android, dan diambil bagian tengahnya di web.** Layar potong untuk web bisa ditambah kalau ada yang membutuhkan.
- **Foto lama dihapus dari perangkat semua orang** begitu perubahannya diterima. Yang sedang offline menghapusnya saat menyambung lagi.
- **Perubahan profil disiarkan ke teman chat lewat `user:updated`.** Karena satu perubahan bisa dikirim ke banyak orang, batasnya 30 kali per jam. Lawan bicara di chat yang masih kosong tidak dikabari, supaya tidak ketahuan siapa yang baru membuka chat dengannya.
- **Yang sudah keluar dari grup melihat huruf awal judulnya**, bukan foto grup. Foto yang dipasang setelah ia keluar tidak boleh terlihat.
- **Semua jawaban server memakai `no-store`.** Tanpa itu, Android menyimpan salinannya sendiri di HP. Saat dicek, isi pesan masih ada di sana setelah keluar dari akun.

## 30 Desember 2026: Video, file, dan pesan suara

- **Video tidak dikompres ulang.** Batasnya 100 MB per file. Mengompres di browser butuh pustaka puluhan megabita, dan di Android butuh modul tambahan. Bisa ditambah nanti tanpa mengubah bentuk pesannya.
- **Lokasi di dalam video ditimpa di tempat.** Kamera HP menyimpannya di bagian `udta`, `meta`, dan `uuid` dalam MP4. Isinya diganti nol dan ukurannya tetap, jadi gambar dan suaranya tidak tersentuh. Kodenya satu berkas kecil di `packages/client-core/src/mp4.ts`, dipakai di web dan Android.
- **Foto dan pesan suara diunduh begitu terlihat. Video dan file menunggu ditekan**, karena bisa besar dan memakan kuota.
- **Video dan file tidak menahan pesan lain.** Yang di atas 5 MB punya antrean sendiri, jadi foto yang dikirim belakangan bisa sampai duluan. Foto dan pesan suara tetap berurutan.
- **Pesan suara memakai AAC dalam MP4**, satu-satunya format yang bisa diputar di semua browser dan HP, termasuk iPhone lama. Browser yang tidak bisa membuatnya memakai Opus dalam WebM. Maksimal 15 menit.
- **Merekam cukup sekali tekan**, tidak perlu ditahan. Lebih mudah untuk orang yang sulit menahan tombol, dan sama di web dan HP. Kalau aplikasinya ditinggalkan, rekamannya berhenti sebentar dan dilanjutkan saat kembali.
- **Nama file dari pengguna lain dibersihkan.** Tanda pemisah folder dan tanda pembalik arah tulisan dibuang, karena yang kedua bisa membuat "gpj.exe" tampil sebagai "exe.jpg".
- **Di web, file selalu disimpan dan tidak pernah dibuka di halaman Chatara**, supaya HTML atau SVG kiriman orang tidak bisa menjalankan skrip di sana.
- **Ikon di Android digambar dengan `View` biasa.** Hanya ada enam bentuk sederhana, jadi modul SVG belum sepadan.

## 30 Desember 2026: Kirim foto

- **Isi foto tidak lewat server aplikasi.** Server hanya memberi alamat sementara yang ditandatangani, lalu perangkat mengunggah dan mengunduh langsung ke penyimpanan file.
- **Penyimpanan lokal bekerja dengan cara yang sama.** Saat pengembangan, server menyediakan alamat bertanda tangan sendiri dan menyimpan ke folder. Jadi jalur yang dipakai aplikasi sama dengan S3, tanpa perlu memasang apa pun.
- **Server hanya tahu ukuran dan pemilik file.** Jenis, lebar, tinggi, dan gambar kecilnya ada di dalam pesan. Dengan begitu tidak ada yang perlu diubah saat isi pesan dan file mulai dienkripsi. Konsekuensinya, penerima yang harus memeriksa jenisnya: hanya JPEG, PNG, WebP, dan GIF yang ditampilkan.
- **Foto dikecilkan sampai sisi terpanjangnya 1.600 piksel** di perangkat pengirim. Foto uji 2 MB jadi sekitar 250 KB. Lokasi dan data kamera ikut hilang karena gambarnya ditulis ulang.
- **Pesan foto tersimpan di perangkat dulu, baru diunggah.** Kalau aplikasinya dimatikan atau sinyal putus, unggahannya diulang sendiri. Foto yang dipilih bersama tetap berurutan, sedangkan teks tidak menunggu foto selesai.
- **Satu file hanya untuk satu pesan**, jadi hak mengunduhnya mengikuti hak membaca pesannya. File yang tidak jadi dikirim dihapus setelah 7 hari.
- **Yang belum dicegah:** selama alamat unggahnya masih berlaku (1 jam), pengirim bisa menimpa isi file dengan isi lain yang ukurannya sama. Ini selesai di Tahap 6, karena kunci enkripsinya hanya cocok dengan isi yang asli.
- **Persentase berhenti di 99% sampai server menjawab.** Data yang sudah diserahkan ke sistem operasi belum tentu sampai.
- **Alamat S3 ditandatangani dengan `aws4fetch`**, satu berkas kecil. AWS SDK membawa puluhan paket, sedangkan yang dibutuhkan hanya tanda tangan dan dua permintaan.
- **Di Android, foto dipilih lewat pemilih foto bawaan**, jadi Chatara tidak meminta izin membuka galeri.

## 30 Desember 2026: Grup

- **Setiap perubahan grup dicatat sebagai pesan `system`** dengan nomor urut seperti pesan biasa, contohnya "Rani menambahkan Doni". Jadi perangkat yang sedang offline mendapat catatannya lewat sinkron yang sama, tanpa jalur terpisah.
- **Yang keluar tetap bisa membaca pesan lamanya**, tetapi hanya sampai saat ia keluar, dengan judul yang berlaku waktu itu. Kalau diajak lagi, pesan selama ia di luar tetap tidak terlihat.
- **Grup selalu punya admin.** Kalau admin terakhir keluar, anggota yang paling lama bergabung menggantikannya. Satu-satunya admin tidak bisa mencabut perannya sendiri.
- **ID grup dibuat di aplikasi**, sama seperti ID pesan. Menekan "Buat grup" lagi setelah sinyal putus tidak membuat grup kedua.
- **Mengirim pesan dan mengubah anggota mengunci baris percakapan yang sama.** Tanpa ini, orang yang sedang dikeluarkan masih bisa menyelipkan satu pesan.
- **Maksimal 256 anggota per grup, dan satu akun bisa mengajak 1.000 orang per hari.** Batas kedua mencegah satu akun menarik ribuan orang asing ke grup.
- **Yang bisa dipilih: teman chat, dan di Android juga kontak yang memakai Chatara.** Orang lain dicari lewat nomor HP, seperti memulai chat biasa.
- **Notifikasi grup memakai judul grup**, bukan nama pengirimnya. Semua pesan di satu chat memakai satu notifikasi, jadi nama pengirim terakhir saja bisa menyesatkan.

Diukur dengan grup 50 anggota di komputer pengembangan: dengan 10 pesan per detik, setiap pesan sampai ke semua anggota dalam sekitar 14 milidetik. Kalau 48 orang mengirim di saat yang sama, semuanya selesai dalam 0,6 detik.

## 30 Desember 2026: Notifikasi di Android

- **Pesan FCM hanya berisi data, dan aplikasi yang menampilkannya.** Dengan begitu setiap chat punya satu notifikasi yang isinya diperbarui, dan nanti isi pesan terenkripsi bisa dibuka di HP sebelum ditampilkan.
- **Google melihat nama pengirim, tidak pernah isi pesannya.** Berbeda dengan Web Push, isi pesan FCM tidak dienkripsi dari server ke HP. Ini ditinjau lagi di Tahap 6 bersama enkripsi end-to-end.
- **Server memanggil FCM langsung**, sekitar 100 baris di `apps/server/src/push/android.ts` dengan `jose` yang sudah dipakai untuk token login. `firebase-admin` membawa banyak paket untuk layanan Firebase lain yang tidak dipakai.
- **HP didaftarkan ulang setiap aplikasinya dibuka**, karena Google bisa mengganti tokennya kapan saja. Token yang sudah tidak berlaku dihapus begitu FCM menjawab demikian.
- **Tidak ada tombol "matikan" di aplikasi.** Untuk mematikan, mengganti suara, atau menyalakan lagi setelah diblokir, tombolnya membuka pengaturan notifikasi milik Android. Jadi hanya ada satu tempat yang menentukan.
- **Berkas dari Firebase tidak masuk repo**, dan tanpa berkas itu aplikasi tetap bisa dibuat lewat `apps/mobile/app.config.js`. Isi `google-services.json` bukan rahasia besar karena ikut di dalam APK, tetapi menunjuk ke projek Firebase pribadi.

## 30 Desember 2026: Masuk di web lewat QR

- **QR hanya berisi kode, bukan rahasianya.** Layar yang menampilkan QR memegang rahasia terpisah untuk menukar kode itu dengan token. Jadi orang yang memotret QR tidak bisa ikut masuk.
- **HP selalu menanyakan dulu**, dengan nama perangkat dari server dan peringatan untuk hanya melanjutkan kalau layarnya ada di depan mata. Penipuan yang paling umum di fitur seperti ini adalah mengirim gambar QR ke korban.
- **Isi QR sengaja bukan tautan.** Kode hanya bisa disetujui lewat pemindai di dalam Chatara, tidak bisa dengan mengetuk tautan di pesan atau situs lain.
- **Persetujuan batal kalau HP yang menyetujui dikeluarkan** sebelum layarnya sempat masuk. Tanpa ini, HP yang dicuri masih bisa membuka jalan masuk baru.
- **Kode berlaku 3 menit dan sekali pakai**, disimpan di Redis. Setelah itu pengguna menekan tombol untuk kode baru, supaya halaman yang ditinggalkan tidak terus bertanya ke server.
- **Web bertanya ke server setiap 2 detik**, tidak lewat Socket.IO, karena Socket.IO hanya menerima yang sudah masuk.
- **Pemindainya `CameraView` dari `expo-camera`**, yang membaca QR di HP tanpa layanan Google Play. Izin mikrofon bawaannya dimatikan lewat `recordAudioAndroid: false`.

## 30 Desember 2026: Versi web yang bisa dipasang, dan notifikasinya

- **Penerima yang menentukan perlu tidaknya notifikasi.** Setiap pesan yang sampai lewat Socket.IO dibalas dengan `visible`. Kalau tidak ada tab yang terlihat, atau tidak ada jawaban dalam 5 detik, server mengirim notifikasi. Hanya melihat apakah perangkat tersambung tidak cukup, karena tab di latar belakang tetap tersambung.
- **Isi notifikasi hanya ID percakapan dan nama pengirim.** Isi pesan tidak pernah lewat layanan push, jadi ini tidak perlu diubah saat pesan mulai dienkripsi. Notifikasi yang tidak sampai dalam 3 hari dibuang.
- **Server hanya mengirim ke layanan push yang dikenal** (Google, Mozilla, Apple, Microsoft). Alamatnya diisi oleh browser, jadi tanpa daftar ini server bisa disuruh menghubungi alamat mana pun, termasuk jaringan dalam.
- **Alamat push dihapus saat perangkat keluar atau dikeluarkan.** Alamat yang dijawab 404 atau 410 juga dihapus. Layanan Microsoft masih menjawab "diterima" setelah langganannya dicabut, jadi alamat lama di sana bisa bertahan lebih lama.
- **Service worker ditulis sendiri**, kurang dari 100 baris di `apps/web/src/sw.ts`. `vite-plugin-pwa` membawa lebih dari 200 paket, sedangkan yang dibutuhkan hanya menyimpan berkas aplikasi dan menampilkan notifikasi.
- **Halaman utama selalu diambil dari jaringan dulu**, dan yang tersimpan dipakai kalau server tidak menjawab dalam 3 detik. Jadi versi baru langsung terpakai tanpa tombol "perbarui".
- **Profil sendiri disimpan di browser**, supaya chat bisa dibuka saat offline. Sesinya tetap dicek ke server begitu tersambung.

## 30 Desember 2026: Cari teman dari kontak

- **Nomor kontak dikirim apa adanya, bukan dalam bentuk hash.** Hash nomor HP mudah dibalik karena kemungkinan nomornya sedikit, jadi hanya memberi rasa aman yang palsu. Sebagai gantinya, nomornya tidak disimpan di server, dan pengguna diberi tahu sebelum izinnya diminta.
- **Dibatasi 20.000 nomor per hari untuk satu akun.** Tanpa batas, siapa pun bisa mendata semua nomor yang memakai Chatara. Batas ini cukup untuk buku kontak besar yang dicek berkali-kali.
- **Aplikasi hanya meminta izin membaca kontak.** Izin menulis yang ikut dibawa `expo-contacts` dibuang lewat `blockedPermissions` di `app.json`.
- **Nama dari buku kontak hanya dipakai di daftar teman.** Daftar chat tetap memakai nama di profil, supaya sama di HP dan web.

## 30 Desember 2026: Chat di aplikasi Android

- **Aturan sinkron ditulis sekali** di `packages/client-core/src/rules.ts`. IndexedDB dan SQLite hanya menyimpan hasilnya, dan keduanya diuji dengan kumpulan tes yang sama.
- **Perintah SQLite dijalankan langsung (sync).** Dengan cara async, perintah lain bisa menyelinap ke tengah transaksi. Yang dibaca hanya puluhan pesan, jadi tampilannya tidak tersendat.
- **Lima percakapan disinkronkan sekaligus.** Login di HP baru dengan 300 chat jadi sekitar 8 detik. Kalau satu per satu, perkiraannya 45 detik. Diukur di emulator dengan mode pengembangan.
- **Satu database per akun, dihapus saat keluar.** Pengguna diperingatkan dulu kalau masih ada pesan yang belum terkirim.

## 30 Desember 2026: Login di aplikasi Android

- **Kode untuk menghubungi server dipakai bersama** lewat `createApi` di `packages/client-core`. Bedanya hanya tempat token refresh: cookie di web, SecureStore di Android.
- **Profil sendiri ikut disimpan di HP**, jadi aplikasi langsung terbuka walau sedang offline. Status loginnya dicek ke server di belakang layar.
- **Permintaan yang tidak dijawab dalam 15 detik dianggap gagal.** React Native tidak punya batas waktu bawaan, jadi tanpa ini tombolnya bisa menunggu selamanya.
- **Data aplikasi tidak ikut cadangan otomatis Google** (`allowBackup: false`), karena nanti isinya riwayat chat. Cadangan sendiri yang terenkripsi ada di Tahap 6.

## 30 Desember 2026: Build Android di Windows

Windows membatasi panjang path 260 karakter, dan build C++ React Native mudah melewatinya. Dua pengaturan mengatasinya tanpa mengubah Windows:

- **`nodeLinker: hoisted` di `pnpm-workspace.yaml`.** Paket ditaruh langsung di `node_modules`, tidak di dalam `node_modules/.pnpm`. Ini saran resmi Expo. Konsekuensinya, paket yang lupa ditulis di `package.json` tetap bisa dipakai tanpa ada peringatan.
- **`apps/mobile/plugins/withShortObjectPaths.js`.** Expo mematikan pemendekan path otomatis milik CMake, dan plugin ini menyalakannya lagi.

`react-native-gesture-handler`, `react-native-reanimated`, dan `react-native-worklets` ikut terpasang karena Expo Router, tetapi belum dipakai. Ketiganya dikeluarkan dari build lewat `expo.autolinking.exclude` di `apps/mobile/package.json`, supaya build lebih ringan. **Hapus dari daftar itu begitu salah satunya dipakai**, karena tanpa itu aplikasinya akan error saat dibuka.

## 30 Desember 2026: Repo publik, enkripsi memakai vodozemac

- **Repo tetap publik**, karena Chatara juga dipakai sebagai portofolio. Belum ada file `LICENSE`, jadi kodenya boleh dilihat tetapi tidak boleh dipakai. Lisensinya ditentukan sebelum rilis.
- **Enkripsi end-to-end memakai vodozemac**, bukan libsignal. Lisensi Apache-2.0 tidak membatasi pilihan lisensi Chatara nanti, sedangkan AGPL milik libsignal mewajibkan kode yang memakainya ikut dibuka dengan lisensi yang sama. Signal juga tidak mendukung pemakaian libsignal di luar aplikasinya.
- **Konsekuensinya**, belum ditemukan versi siap pakai untuk React Native, jadi di Android kemungkinan perlu penghubung sendiri. Itu dibuktikan lewat percobaan kecil di awal Tahap 6. Kalau gagal, pilihan ini ditinjau lagi.

## 30 Desember 2026: Chat di perangkat

- **Tampilan hanya membaca IndexedDB.** `client-core` menulis ke sana, dan layar berubah sendiri lewat Dexie, juga di tab lain. Karena itu chat tetap bisa dibaca dan ditulis saat offline.
- **Yang disimpan cukup dua batas per percakapan:** semua pesan dari `firstSeq` sampai `syncedSeq` ada di perangkat. Pesan yang nomornya melompat tidak disimpan. Yang terlewat diambil dulu dari server, jadi riwayat tidak pernah bolong.
- **Pesan dikirim satu per satu.** Pesan berikutnya menunggu jawaban untuk yang sebelumnya. Lebih lambat daripada sekaligus, tetapi urutannya pasti sama dengan urutan menulisnya.
- **Sambungan diputus kalau server tidak menjawab dalam 10 detik.** Socket.IO sendiri baru sadar jaringannya mati setelah puluhan detik.
- **Riwayat di browser dihapus saat keluar**, karena komputernya bisa dipakai orang lain. Setelah login lagi, riwayat diambil dari server.

## 30 Desember 2026: Pengiriman pesan

- **Nomor urut `seq` dibuat dengan mengunci baris percakapan.** Dua pesan yang datang bersamaan menunggu giliran, jadi nomornya tidak pernah kembar atau terlewat. Aplikasi bisa tahu ada pesan yang hilang hanya dari nomor yang melompat.
- **Pengiriman ulang disiarkan lagi.** Kalau server mati tepat setelah menyimpan pesan, siaran pertamanya tidak pernah terjadi. Aplikasi mengabaikan pesan dengan ID yang sudah dimilikinya.
- **Sambungan Socket.IO diputus begitu perangkat dikeluarkan**, dan perangkatnya dicek lagi di setiap pengiriman pesan.
- **Pencarian nomor HP dibatasi 60 kali per jam per akun**, supaya tidak ada yang mendata semua nomor pemakai Chatara.
- **Chat yang belum ada pesannya tidak muncul di daftar lawan bicara.**

## 30 Desember 2026: Token refresh tahan sinyal putus

- **Token pengganti dihitung dari token lama, bukan diacak.** Kalau jawaban server hilang di jalan, aplikasi mengirim ulang token lama dan mendapat pengganti yang sama. Dengan token acak, pengguna terpaksa login ulang dan server membayar SMS lagi. Cara ini juga membuat beberapa tab browser bisa memperpanjang login bersamaan.
- **Konsekuensinya**, token yang dicuri masih berlaku sampai penggantinya dipakai, dan pencurinya tidak langsung ketahuan. Pemilik akun bisa mengeluarkannya lewat daftar perangkat.
- **Perangkat dicek ke database di setiap permintaan**, tidak cukup dari isi token akses. Tanpa itu, perangkat yang dikeluarkan masih punya akses sampai 15 menit.
- **Login berakhir setelah 30 hari tidak dipakai.** Setiap perpanjangan memulai hitungannya dari awal.

## 30 Desember 2026: Login dengan OTP

- **Kode OTP disimpan sebagai HMAC memakai `JWT_SECRET`, bukan hash biasa.** Kode 6 angka hanya punya sejuta kemungkinan, jadi hash biasa bisa ditebak dalam sekejap kalau isi Redis bocor.
- **Pengecekan kode dan pembatas permintaan memakai skrip Lua di Redis.** Setiap skrip jalan utuh tanpa disela, jadi banyak tebakan yang datang bersamaan tetap terhitung semua.
- **Batas permintaan kode:** 1 kali per 60 detik dan 5 kali per jam untuk satu nomor, 30 kali per jam untuk satu IP. Batas IP dibuat longgar karena banyak pengguna data seluler berbagi satu IP.
- **ID pengguna dan perangkat dibuat PostgreSQL** lewat `uuidv7()`, bawaan sejak versi 18. ID pesan tetap dibuat di perangkat pengirim.
- **Di belakang proxy, `trustProxy` di Fastify harus diatur.** Tanpa itu semua pengguna terlihat datang dari satu IP dan berbagi batas yang sama.

## 30 Desember 2026: Drizzle, bukan Prisma

Rancangan awal memakai Prisma. Diganti sebelum ada kode yang memakainya, karena:

- Prisma 8 baru stabil 22 Desember 2026 dan cara pakainya berbeda total dari Prisma 7.
- Prisma 7 masih dirawat 18 bulan lagi, jadi memulai dari sana berarti harus pindah di tengah jalan.
- Drizzle ditulis penuh dengan TypeScript dan tidak mengunduh program tambahan.

## 30 Desember 2026: Biome untuk lint dan format

Satu alat menggantikan ESLint dan Prettier, dengan satu file pengaturan.

## 30 Desember 2026: Server langsung menjalankan TypeScript

Node.js 24 bisa menjalankan file `.ts` tanpa proses build. Syaratnya, kode tidak memakai fitur seperti `enum` dan `namespace`. Pengaturan `erasableSyntaxOnly` di `tsconfig.base.json` menolaknya otomatis. Pengecekan tipe tetap lewat `pnpm typecheck`.

## 30 Desember 2026: Port 5433 dan 6380

PostgreSQL dan Redis memakai port yang tidak umum di komputer lokal, supaya tidak bentrok dengan projek lain yang memakai 5432 dan 6379.
