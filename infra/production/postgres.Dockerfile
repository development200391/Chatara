# PostgreSQL dengan pgBackRest. Dipakai oleh database, dan oleh penjadwal cadangannya.
FROM postgres:18-alpine
RUN apk add --no-cache pgbackrest supercronic
COPY --chmod=755 infra/production/backup /backup
