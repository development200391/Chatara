#!/bin/sh
# Mengganti isi database dengan cadangan. Dijalankan oleh pulihkan.sh di folder luarnya.
set -eu
mkdir -p -m 700 "$PGBACKREST_PG1_PATH"
if [ $# -gt 0 ]; then
  set -- --type=time "--target=$1" --target-action=promote
fi
pgbackrest --delta --log-level-console=info "$@" restore
