#!/bin/sh
# Memulihkan cadangan terbaru ke folder sementara, untuk memastikan cadangannya memang bisa dipakai.
# Database yang asli tidak disentuh. Hasilnya selalu dikabarkan, jadi kalau kabarnya tidak datang,
# berarti ada yang salah.
set -eu
folder=/var/lib/postgresql/coba-pulih

clean() {
  pg_ctl -D "$folder" -s -m immediate stop 2> /dev/null || true
  rm -rf "$folder"
}
finish() {
  status=$?
  clean
  [ $status -eq 0 ] || /backup/kabari.sh "Uji pemulihan cadangan GAGAL."
}
count() {
  psql -At -c "select count(*) from messages" "$@"
}

clean
trap finish EXIT
mkdir -m 700 "$folder"
pgbackrest --pg1-path="$folder" --archive-mode=off restore
pg_ctl -D "$folder" -s -w -t 3600 -l "$folder/log" \
  -o "-c listen_addresses= -c unix_socket_directories=$folder" start
/backup/kabari.sh "Uji pemulihan cadangan berhasil: $(count -h "$folder") pesan di cadangan, $(count) di server."
