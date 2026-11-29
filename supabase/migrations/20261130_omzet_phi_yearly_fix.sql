-- Ringkasan tahunan per ADP buat halaman Omzet PHI — "data_fix" (diminta
-- user, diolah manual oleh atasannya dari 3 sumber: sheet STT, TARGET,
-- NOVEMBER DASHBOARD di Excel "PHI_STT.xlsx", via pivot table + VLOOKUP).
-- BUKAN hasil sync otomatis dari Ficom (datanya sudah "diolah" manusia),
-- jadi masuknya lewat UPLOAD .xlsx manual di halaman Omzet PHI, sama pola
-- kayak SFA Upload/Ficom Upload yang sudah ada.
--
-- "year" diambil dinamis dari header kolom pas parsing (mis. "STT 2026"
-- -> year=2026), BUKAN di-hardcode 2026 di skema -- biar upload tahun
-- depan (format sama, header "2027") tetap jalan tanpa migration baru.
CREATE TABLE IF NOT EXISTS omzet_phi_yearly_fix (
  id                   uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  year                 integer NOT NULL,
  adp_name             text NOT NULL,
  city                 text,
  stt_prev_year        numeric, -- "STT {year-1}" di Excel
  stt_current_year     numeric, -- "STT {year}"
  target_current_year  numeric, -- "Target {year}"
  pct_cont             numeric, -- "%Cont {year}" (share thd total nasional)
  achievement          numeric, -- "Ach {year}" (STT current / Target current)
  growth               numeric, -- YoY: (STT current - STT prev) / STT prev
  cb_total             numeric, -- "CB Total"
  mtd_oa               numeric, -- "MTD OA"
  pct_oa_vs_cb         numeric, -- "%OA vs CB" (MTD OA / CB Total)
  uploaded_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (year, adp_name)
);

CREATE INDEX IF NOT EXISTS idx_omzet_phi_yearly_fix_year ON omzet_phi_yearly_fix (year);

ALTER TABLE omzet_phi_yearly_fix DISABLE ROW LEVEL SECURITY;
