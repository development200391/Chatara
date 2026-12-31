#!/bin/sh
# Memulihkan database dari cadangan.
#   sh pulihkan.sh                               sampai perubahan terakhir yang sempat dicadangkan
#   sh pulihkan.sh "2027-01-31 14:05:00+07"      sampai waktu itu saja
set -eu
cd "$(dirname "$0")"

echo "Isi database di server ini akan diganti dengan cadangan${1:+ sampai $1}."
printf 'Ketik "pulihkan" untuk melanjutkan: '
read -r answer
[ "$answer" = pulihkan ] || exit 1

docker compose stop web server backup postgres
docker compose run --rm --no-deps backup /backup/pulihkan.sh "$@"
docker compose up -d --wait postgres
docker compose run --rm --no-deps server node src/admin.ts setelah-pulih
docker compose up -d
