import { NextRequest, NextResponse } from "next/server"
import { callAgent, AgentUnavailableError } from "@/lib/phiDebugAgent"

// Dekripsi fileset .7z lewat ops-agent (jalan di jaringan kantor) yang
// nerusin ke "All About Fileset" (ss-qa-app.mayora.co.id/web-fileset).
// DIKONFIRMASI dari tes live di Vercel: situs ini reachable dari WiFi/
// internet biasa TAPI connect timeout (UND_ERR_CONNECT_TIMEOUT) kalau
// dipanggil langsung dari IP datacenter Vercel -- sama persis pola
// Logix, jadi TETAP butuh relay (bukan panggil langsung dari sini).
// Endpoint extract7z-nya STATELESS: cukup kirim isi file .7z apa adanya
// (base64), nggak perlu file itu ada di "Bank" mereka.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { base64 } = body as { base64?: string }
  if (!base64) return NextResponse.json({ error: "File .7z belum diupload" }, { status: 400 })

  try {
    const result = await callAgent<{ ok: boolean; name?: string; text?: string; mode?: string; count?: number }>(
      "/fileset/decrypt", { base64 }
    )
    return NextResponse.json(result)
  } catch (e) {
    const status = e instanceof AgentUnavailableError ? 503 : 500
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status })
  }
}
