#!/bin/sh
# Mengabari pengelola lewat ALERT_URL, dan mencatatnya di log.
echo "$*"
[ -n "${ALERT_URL:-}" ] || exit 0
wget -q -T 20 -O /dev/null --post-data "Chatara: $*" "$ALERT_URL" || echo "Kabarnya gagal dikirim."
