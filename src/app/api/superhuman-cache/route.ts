import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { SUPERHUMAN_TABLES } from "@/lib/superhumanSync"

interface CacheRow { row_id: string; row_name: string | null; values: Record<string, unknown>; updated_at: string }

// Dibaca halaman CODA -- GANTIKAN live-query ke Coda (lihat
// superhuman-sync/route.ts yang ngisi tabelnya). Supabase sendiri punya
// limit 1000 baris per query default, jadi WAJIB .range() looping buat
// table gede kayak Plan Pilot (~9900 baris), sama persis alasannya kayak
// pagination Coda di superhumanSync.ts.
export async function GET(req: NextRequest) {
  const tableKey = req.nextUrl.searchParams.get("table")
  if (!tableKey || !SUPERHUMAN_TABLES.some(t => t.key === tableKey)) {
    return NextResponse.json({ error: `Param table wajib diisi & valid (${SUPERHUMAN_TABLES.map(t => t.key).join(", ")})` }, { status: 400 })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const supabase = createClient(supabaseUrl, supabaseAnonKey)

  const PAGE = 1000
  const all: CacheRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("superhuman_cache")
      .select("row_id,row_name,values,updated_at")
      .eq("table_key", tableKey)
      .range(from, from + PAGE - 1)
    if (error) return NextResponse.json({ error: `Gagal baca cache: ${error.message}` }, { status: 500 })
    all.push(...(data || []))
    if (!data || data.length < PAGE) break
  }

  const items = all.map(r => ({ id: r.row_id, name: r.row_name || undefined, values: r.values }))
  const lastSyncedAt = all.reduce<string | null>((max, r) => (!max || r.updated_at > max ? r.updated_at : max), null)
  return NextResponse.json({ items, lastSyncedAt })
}
