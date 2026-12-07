import { NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"

// Daftar "Cabang" buat dropdown di halaman Error Debugger PHI (lihat
// src/app/dashboard/phi-error-debugger/page.tsx) -- data ini cuma label +
// agent_vm_key (ID opaque), BUKAN host/kredensial SSH asli (itu disimpan
// LOKAL di ops-agent, lihat ops-agent/README.md).
export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const supabase = createClient(supabaseUrl, supabaseAnonKey)

  const { data, error } = await supabase
    .from("phi_debug_targets")
    .select("id,adp_code,distributor_name,agent_vm_key,environment_label,services")
    .order("distributor_name")

  if (error) return NextResponse.json({ error: `Gagal ambil daftar target: ${error.message}` }, { status: 500 })
  return NextResponse.json({ targets: data || [] })
}
