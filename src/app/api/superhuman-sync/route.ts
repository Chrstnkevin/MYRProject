import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { SuperhumanDocsError } from "@/lib/superhumanDocs"
import { SUPERHUMAN_TABLES, syncSuperhumanTable } from "@/lib/superhumanSync"

// Plan Pilot (~9900 baris) butuh ~10 round-trip SEQUENTIAL ke Coda
// (pagination-nya nggak bisa diparalel, tiap halaman butuh nextPageLink
// dari respons halaman sebelumnya), ditambah resolve table/Doc (beberapa
// round-trip lagi kalau ada >1 kandidat table sama nama) -- 60 detik
// TERBUKTI kadang kurang (Vercel motong function di tengah jalan, balik
// halaman error platform bukan JSON kita, bikin tombol Refresh error
// "Unexpected token... is not valid JSON" di client). Dinaikin ke 300
// sama kayak omzet-phi-sync.
export const maxDuration = 300

async function runSync(onlyKey: string | null) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const supabase = createClient(supabaseUrl, supabaseAnonKey)

  const defs = onlyKey ? SUPERHUMAN_TABLES.filter(t => t.key === onlyKey) : SUPERHUMAN_TABLES
  if (defs.length === 0) return NextResponse.json({ error: `Table key "${onlyKey}" nggak dikenal` }, { status: 400 })

  const results: Record<string, { count: number } | { error: string }> = {}
  for (const def of defs) {
    try {
      results[def.key] = await syncSuperhumanTable(supabase, def)
    } catch (e) {
      const msg = e instanceof SuperhumanDocsError || e instanceof Error ? e.message : String(e)
      results[def.key] = { error: msg }
    }
  }
  const hasError = Object.values(results).some(r => "error" in r)
  return NextResponse.json({ ok: !hasError, results }, { status: hasError ? 500 : 200 })
}

// Dipanggil scheduler eksternal (cron-job.org dkk) tiap 15 menit. Guard
// CRON_SECRET SAMA pola kayak sync lain (ficom-edi-sync dst) -- kalau
// env var-nya nggak di-set, jalan tanpa auth.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const table = req.nextUrl.searchParams.get("table")
  return runSync(table)
}

// Dipanggil tombol "Refresh" di halaman CODA -- body { table: "plan-pilot" }
// buat sync 1 table aktif aja (bukan ketiganya), biar klik Refresh user
// nggak nunggu Plan Pilot kelar dulu kalau yang lagi dibuka cuma ADOP.
export async function POST(req: NextRequest) {
  let table: string | null = null
  try {
    const body = await req.json()
    table = body?.table || null
  } catch {
    // body kosong -- sync semua table
  }
  return runSync(table)
}
