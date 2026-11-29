-- mpp_alert_detail, mpp_alert_snapshot, m_dashboard_health dibuat DI LUAR
-- migration terlacak manapun di repo ini (kemungkinan besar lewat Table
-- Editor Supabase langsung, bukan SQL Editor) -- bedanya penting: tabel
-- yang dibikin lewat Table Editor defaultnya RLS ON tanpa policy apapun,
-- SEMUA tabel lain di app ini eksplisit DISABLE ROW LEVEL SECURITY lewat
-- migration (server-side pakai anon key, bukan auth user biasa, jadi RLS
-- cuma bikin ribet tanpa manfaat keamanan nyata di sini).
--
-- Dampaknya BARU KETAUAN sekarang: DELETE di mpp-health-sync (ganti baris
-- "replace" tiap sync, lihat src/app/api/mpp-health-sync/route.ts) diam-
-- diam nggak pernah kena (RLS blokir TANPA error -- PostgREST balikin "0
-- rows affected", bukan error, jadi lolos dari pengecekan manapun), bikin
-- mpp_alert_detail numpuk terus tiap sync sampai 192MB -- penyebab utama
-- Database Size Supabase lewat kuota Free Plan (103%).
ALTER TABLE mpp_alert_detail DISABLE ROW LEVEL SECURITY;
ALTER TABLE mpp_alert_snapshot DISABLE ROW LEVEL SECURITY;
ALTER TABLE m_dashboard_health DISABLE ROW LEVEL SECURITY;
