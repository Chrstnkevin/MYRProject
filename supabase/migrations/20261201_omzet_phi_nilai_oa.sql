-- Field "oa" (Outlet Active, dipakai buat "MTD OA" di Ringkasan Tahunan)
-- dari EDI200001 "EDI OMSET DASHBOARD" -- respons EDI yang SAMA dengan
-- nilai_omset/nilai_cbcover yang sudah disimpan, cuma field ini sebelumnya
-- kelewat nggak diambil (lihat src/app/api/omzet-phi-sync/route.ts).
ALTER TABLE omzet_phi_snapshot ADD COLUMN IF NOT EXISTS nilai_oa numeric;
