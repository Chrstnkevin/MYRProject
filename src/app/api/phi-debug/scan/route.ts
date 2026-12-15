import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { callAgent, AgentUnavailableError } from "@/lib/phiDebugAgent"

// PENTING: "search"/"mode" di sini CUMA filter teks biasa di JS, diterapkan
// SETELAH baris log mentah ditarik ops-agent -- TIDAK PERNAH dikirim jadi
// bagian command SSH (lihat ops-agent/src/server.js). Jadi kotak search di
// UI nggak bisa dipakai buat nge-inject command tambahan ke VM manapun.
const ERROR_PATTERN = /\b(ERROR|FATAL|Exception|Caused by:|\tat\s)\b/
const SQL_PATTERN = /\b(Hibernate:|select\s|insert\s+into|update\s+\w+\s+set|delete\s+from)\b/i

type Mode = "error" | "error_sql" | "all"

function matchesMode(line: string, mode: Mode): boolean {
  if (mode === "all") return true
  if (mode === "error") return ERROR_PATTERN.test(line)
  return ERROR_PATTERN.test(line) || SQL_PATTERN.test(line)
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { targetId, serviceKey, mode = "error_sql", search = "", lines = 500 } = body || {}
  if (!targetId || !serviceKey) {
    return NextResponse.json({ error: "targetId & serviceKey wajib diisi" }, { status: 400 })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const supabase = createClient(supabaseUrl, supabaseAnonKey)

  const { data: target, error: targetErr } = await supabase
    .from("phi_debug_targets")
    .select("agent_vm_key")
    .eq("id", targetId)
    .maybeSingle()
  if (targetErr) return NextResponse.json({ error: `Gagal ambil target: ${targetErr.message}` }, { status: 500 })
  if (!target) return NextResponse.json({ error: "Target nggak ketemu" }, { status: 404 })

  try {
    const { raw } = await callAgent<{ raw: string }>("/scan", {
      targetKey: target.agent_vm_key,
      serviceKey,
      lines,
    })
    const allLines = raw.split("\n").filter(Boolean)
    const searchLower = String(search).toLowerCase()
    const filtered = allLines.filter(l => matchesMode(l, mode as Mode) && (!searchLower || l.toLowerCase().includes(searchLower)))
    return NextResponse.json({ lines: filtered, totalRaw: allLines.length })
  } catch (e) {
    const status = e instanceof AgentUnavailableError ? 503 : 500
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status })
  }
}
