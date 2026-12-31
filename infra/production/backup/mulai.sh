#!/bin/sh
# Menyiapkan tempat cadangan, lalu menjalankan jadwalnya.
set -eu
trap '[ $? -eq 0 ] || { /backup/kabari.sh "Cadangan database tidak bisa disiapkan."; sleep 300; }' EXIT

pgbackrest stanza-create
# Catatan perubahan saja tidak bisa dipulihkan, jadi harus ada satu salinan lengkap dulu.
pgbackrest info --output=json | grep -q '"type":"full"' || pgbackrest --type=full backup
trap - EXIT
exec supercronic -passthrough-logs /backup/jadwal
