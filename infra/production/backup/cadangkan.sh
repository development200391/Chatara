#!/bin/sh
# Membuat salinan lengkap. Yang lebih lama dari batasnya ikut dihapus.
pgbackrest --type=full backup || /backup/kabari.sh "Cadangan harian database gagal."
