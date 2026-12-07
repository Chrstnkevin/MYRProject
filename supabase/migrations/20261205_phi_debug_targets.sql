-- "Error Debugger PHI" (diminta user, nyontoh tool serupa internal lain
-- yang bisa connect ke VM distributor buat scan log + toggle SQL debug +
-- analisa AI) -- lihat src/app/dashboard/phi-error-debugger/page.tsx.
--
-- PENTING soal keamanan: tabel ini TIDAK PERNAH nyimpen kredensial SSH
-- (user/password/private key) ke VM manapun. `agent_vm_key` cuma ID
-- OPAQUE (mis. "B203") yang dikirim ke "ops-agent" (service kecil yang
-- jalan di komputer/server kantor yang punya akses VPN ke VM PHI, lihat
-- ops-agent/README.md) -- agent itu sendiri yang nyimpen LOKAL (di luar
-- repo & Supabase) pemetaan agent_vm_key -> host/user/key/log path yang
-- sebenarnya. Vercel/Supabase nggak pernah pegang SSH credential apapun.
CREATE TABLE IF NOT EXISTS phi_debug_targets (
  id               uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  adp_code         text NOT NULL,
  distributor_name text NOT NULL,
  agent_vm_key     text NOT NULL, -- ID yg dikenali ops-agent, BUKAN hostname/IP asli
  environment_label text NOT NULL DEFAULT 'APP (Live)',
  -- Daftar service yg bisa dipilih di dropdown utk target ini, mis.
  -- [{"key":"data-transfer-management","label":"Data Transfer Management"}]
  -- -- "key" HARUS cocok sama key service yg dikenal ops-agent (lihat
  -- ops-agent/config/targets.example.json), biar agent tau log path &
  -- enable/disable command mana yg dipanggil.
  services         jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_vm_key)
);

CREATE INDEX IF NOT EXISTS idx_phi_debug_targets_adp_code ON phi_debug_targets (adp_code);

ALTER TABLE phi_debug_targets DISABLE ROW LEVEL SECURITY;
