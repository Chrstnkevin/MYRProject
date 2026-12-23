-- ============================================================
-- FICOM KPI HARIAN — snapshot harian KPI dashboard Main Ficom
-- (endpoint api/dashboard/treeChange?superiorId=<SD>&updDate=<tgl>),
-- yang sebelumnya di-screenshot manual tiap hari. Disimpan per hari biar
-- bisa dibandingkan dengan hari-hari sebelumnya di /dashboard/ficom-daily.
--
-- 1 baris per (snapshot_date, emp_id, keterangan). keterangan = kode
-- metric dari API (OMSET = "STT" di UI Ficom, CBCOVER = "MCP", dst —
-- mapping label ada di src/app/dashboard/ficom-daily/page.tsx).
-- Nilai disimpan APA ADANYA dari API (sama dengan angka yang tampil di
-- tab Main Ficom), tidak dikali/dibagi.
-- ============================================================
CREATE TABLE IF NOT EXISTS ficom_kpi_daily (
  id             uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  snapshot_date  date NOT NULL,
  emp_id         text NOT NULL,
  emp_name       text,
  keterangan     text NOT NULL,
  target         numeric,
  nilai          numeric,
  persen         numeric,
  synced_at      timestamptz DEFAULT now(),
  UNIQUE (snapshot_date, emp_id, keterangan)
);

CREATE INDEX IF NOT EXISTS idx_ficom_kpi_daily_date ON ficom_kpi_daily (snapshot_date);

-- Sama kayak semua tabel lain di app ini: server-side pakai anon key,
-- jadi RLS dimatikan eksplisit (lihat 20261129_mpp_health_rls_fix.sql
-- soal bahaya RLS ON tanpa policy: write gagal DIAM-DIAM).
ALTER TABLE ficom_kpi_daily DISABLE ROW LEVEL SECURITY;
