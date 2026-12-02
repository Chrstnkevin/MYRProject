-- Fix "canceling statement due to statement timeout" pas baca
-- superhuman_cache (lihat src/app/api/superhuman-cache/route.ts) --
-- tabel ini di-UPSERT tiap sync (cron 15 menit + tombol Refresh manual,
-- lihat syncSuperhumanTable di src/lib/superhumanSync.ts), dan UPSERT di
-- Postgres SELALU nulis baris versi baru (MVCC), bukan nimpa di tempat --
-- baris lama jadi "dead tuple" yang numpuk kalau autovacuum default
-- (threshold scale factor 20%) nggak ngejar frekuensi sync-nya, bikin
-- scan table_key='plan-pilot' (walau sudah ada index) jadi lambat sampai
-- kena statement_timeout.
--
-- Diturunin threshold-nya biar autovacuum lebih agresif/sering jalan di
-- tabel ini spesifik (bukan global, supaya nggak bebanin tabel lain yang
-- nggak seberat ini write-nya).
ALTER TABLE superhuman_cache SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.02
);

-- PENTING: bloat yang SUDAH numpuk sebelum migration ini nggak otomatis
-- kebersihin cuma dari ganti setting di atas -- autovacuum baru jalan
-- lagi nanti nunggu threshold baru kesentuh. Buat beresin bloat yang
-- ADA SEKARANG, jalankan manual SEKALI lagi (statement terpisah, Postgres
-- nolak VACUUM di dalam transaction block, makanya nggak digabung migration
-- CREATE/ALTER di atas kalau dijalanin lewat tool yang transactional):
--
--   VACUUM (VERBOSE, ANALYZE) superhuman_cache;
--
-- Jalankan baris VACUUM itu terpisah di Supabase SQL Editor (paste &
-- run sendiri, bukan sekaligus sama ALTER TABLE di atas).
