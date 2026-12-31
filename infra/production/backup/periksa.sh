#!/bin/sh
# Memastikan perubahan database masih sampai ke tempat cadangan, dan disknya belum hampir penuh.
pgbackrest check || /backup/kabari.sh "Perubahan database tidak sampai ke tempat cadangan."

used=$(df -P /var/lib/postgresql | awk 'NR == 2 { print $5 + 0 }')
[ "$used" -lt 85 ] || /backup/kabari.sh "Disk server sudah terisi $used%."
