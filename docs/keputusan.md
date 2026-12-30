# Catatan keputusan

Yang terbaru di atas. Setiap catatan menjawab dua hal: apa yang dipilih, dan kenapa.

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
