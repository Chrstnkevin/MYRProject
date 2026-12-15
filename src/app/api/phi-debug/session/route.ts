import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { callAgent, AgentUnavailableError } from "@/lib/phiDebugAgent"

async function resolveAgentVmKey(targetId: string): Promise<string> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const supabase = createClient(supabaseUrl, supabaseAnonKey)
  const { data, error } = await supabase.from("phi_debug_targets").select("agent_vm_key").eq("id", targetId).maybeSingle()
  if (error) throw new Error(`Gagal ambil target: ${error.message}`)
  if (!data) throw new Error("Target nggak ketemu")
  return data.agent_vm_key
}

const DEFAULT_DURATION_MS = 5 * 60 * 1000

// action: "start" | "stop" | "status"
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { targetId, serviceKey, action } = body || {}
  if (!targetId || !serviceKey || !action) {
    return NextResponse.json({ error: "targetId, serviceKey & action wajib diisi" }, { status: 400 })
  }

  try {
    const agentVmKey = await resolveAgentVmKey(targetId)

    if (action === "start") {
      const result = await callAgent<{ ok: true; expiresAt: number }>("/debug/start", {
        targetKey: agentVmKey, serviceKey, durationMs: DEFAULT_DURATION_MS,
      })
      return NextResponse.json(result)
    }
    if (action === "stop") {
      const result = await callAgent<{ ok: true }>("/debug/stop", { targetKey: agentVmKey, serviceKey })
      return NextResponse.json(result)
    }
    if (action === "status") {
      const result = await callAgent<{ raw: string; session: { active: boolean; expiresAt?: number; remainingMs?: number } }>(
        "/status", { targetKey: agentVmKey, serviceKey }
      )
      return NextResponse.json(result)
    }
    return NextResponse.json({ error: `action "${action}" nggak dikenal` }, { status: 400 })
  } catch (e) {
    const status = e instanceof AgentUnavailableError ? 503 : 500
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status })
  }
}
