import { NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { callAgent, AgentUnavailableError } from "@/lib/opsAgent"

// Lihat catatan lengkap di /api/logix-tickets/route.ts — masalah &
// fix-nya SAMA (ECONNRESET 100% dari Vercel, khas WAF blokir IP
// datacenter), login+fetch-nya dipindah ke ops-agent (ops-agent/src/
// logix.js), route ini cuma nerusin lewat callAgent.
//
// Sumber data SLA/timing respon tiket (Response TAS, Time BR, Time Solved,
// dst) — endpoint TERPISAH dari /api/logix-tickets (yang pakai
// /ticketing/json), skema kolomnya beda total (lihat SLA_FIELDS di
// ops-agent/src/logix.js, dikonfirmasi dari capture DevTools user
// langsung, BUKAN tebakan).

export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const supabase = createClient(supabaseUrl, supabaseAnonKey)

  const { data: cred, error: credErr } = await supabase
    .from("logix_credentials")
    .select("email,password")
    .eq("id", 1)
    .maybeSingle()

  if (credErr) return NextResponse.json({ error: `Gagal ambil kredensial: ${credErr.message}` }, { status: 500 })
  if (!cred?.email || !cred?.password) {
    return NextResponse.json({ error: 'Kredensial Logix belum diisi — buka "Kelola Kredensial" di halaman Ticket Logix dulu.' }, { status: 400 })
  }

  try {
    const relay = await callAgent<{ ok: boolean; error?: string; status?: number; text?: string }>(
      "/logix/fetch", { email: cred.email, password: cred.password, kind: "sla" }
    )
    if (!relay.ok) return NextResponse.json({ error: relay.error || "Login Logix gagal" }, { status: 401 })

    const text = relay.text || ""
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      const jsonStart = text.indexOf('{"draw"')
      if (jsonStart !== -1) {
        try { json = JSON.parse(text.slice(jsonStart)) } catch { /* tetap gagal, lanjut ke error di bawah */ }
      }
      if (json === undefined) {
        return NextResponse.json({
          error: "Respons SLA bukan JSON — sesi Logix mungkin tidak valid atau format request perlu disesuaikan.",
          raw: text.slice(0, 3000),
          httpStatus: relay.status,
        }, { status: 502 })
      }
    }

    return NextResponse.json(json)
  } catch (e) {
    const status = e instanceof AgentUnavailableError ? 503 : 500
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status })
  }
}
