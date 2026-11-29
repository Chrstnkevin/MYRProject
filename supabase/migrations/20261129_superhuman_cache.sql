-- ============================================================
-- Cache persisten buat data Superhuman Docs (rebrand Coda, lihat
-- src/lib/superhumanDocs.ts) yang dipakai halaman CODA (Plan Pilot,
-- ADOP, Semua Dokumen). SEBELUMNYA halaman ini live-query ke API Coda
-- tiap kali dibuka — lambat (Plan Pilot ~9900 baris perlu ~10
-- round-trip SEQUENTIAL ke Coda, nggak bisa diparalel) dan cache
-- in-memory di server nggak reliable (instance serverless Vercel bisa
-- cold-start ulang kapan aja, cache ilang). Sekarang data di-sync
-- terjadwal (cron-job.org -> /api/superhuman-sync, lihat
-- src/lib/superhumanSync.ts) ke tabel ini, halaman CODA baca dari sini
-- (instan) bukan live ke Coda lagi.
--
-- Skema generik (table_key + row_id + values jsonb) ngikutin bentuk
-- data Coda apa adanya (`CodaRowItem.values: Record<string, unknown>`)
-- -- kolom di tiap table Coda beda-beda & bisa berubah, jadi disimpan
-- sebagai JSON daripada bikin kolom SQL kaku per field.
--
-- Upsert per sync (BUKAN insert/log baru tiap kali) -- ukuran tabel
-- TETAP FLAT walau di-sync tiap 15 menit, nggak membengkak seiring
-- waktu. Baris yang hilang dari Coda (dihapus/dipindah) kebaca dari
-- updated_at yang nggak ke-refresh di sync terbaru, dibersihkan di
-- src/lib/superhumanSync.ts.
CREATE TABLE IF NOT EXISTS superhuman_cache (
  table_key   text NOT NULL, -- "plan-pilot" | "adop" | "semua-dokumen"
  row_id      text NOT NULL, -- row ID asli dari Coda
  row_name    text,
  values      jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_key, row_id)
);

CREATE INDEX IF NOT EXISTS idx_superhuman_cache_table_key ON superhuman_cache (table_key);

ALTER TABLE superhuman_cache DISABLE ROW LEVEL SECURITY;
