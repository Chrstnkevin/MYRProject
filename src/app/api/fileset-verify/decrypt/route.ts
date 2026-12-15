import { NextRequest, NextResponse } from "next/server"
import { decryptFileset } from "@/lib/ssqaappAuth"

// Dekripsi fileset .7z -- dipanggil LANGSUNG ke "All About Fileset"
// (ss-qa-app.mayora.co.id, reachable dari luar, lihat ssqaappAuth.ts),
// TANPA ops-agent. Endpoint extract7z-nya STATELESS: cukup kirim isi
// file .7z apa adanya (base64), nggak perlu file itu ada di "Bank" mereka.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { base64 } = body as { base64?: string }
  if (!base64) return NextResponse.json({ error: "File .7z belum diupload" }, { status: 400 })

  try {
    const result = await decryptFileset(base64)
    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
