import { NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { callAgent, AgentUnavailableError } from "@/lib/opsAgent"

// Server Logix nge-reset koneksi (ECONNRESET) 100% dari waktu kalau
// dipanggil LANGSUNG dari Vercel, tapi aman dari jaringan biasa (local
// dev user aman, terbukti juga dari ops-agent — lihat ops-agent/src/
// logix.js) — khas WAF yang nge-block range IP datacenter/cloud, bukan
// gangguan jaringan sesaat (sudah dicoba retry + pindah region
// Singapura sebelumnya, tetap gagal total). Fix: login+fetch ke Logix
// SEKARANG dijalanin di ops-agent (mesin kantor, IP-nya nggak diblokir),
// route ini cuma nerusin lewat callAgent — SAMA infra yang dipakai fitur
// Error Debugger PHI (src/app/dashboard/phi-error-debugger), beda
// endpoint doang (/logix/fetch, bukan /scan dkk).
//
// Logix (phi.logix.my.id) pakai sesi cookie HttpOnly (ci_session) — beda
// dari Ficom yang pakai token di header Authorization. Login & kelola
// sesinya dilakukan ops-agent (lihat ops-agent/src/logix.js), bukan di
// sini ataupun di browser.

// Urutan field TICKET_FIELDS & dataTablesBody() (request DataTables ke
// Logix) sekarang hidup di ops-agent/src/logix.js, bukan di sini lagi —
// dipindah bareng login+fetch-nya, lihat komentar di atas.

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
    return NextResponse.json({ error: 'Kredensial Logix belum diisi — buka "Kelola Kredensial" di halaman ini dulu.' }, { status: 400 })
  }

  try {
    const relay = await callAgent<{ ok: boolean; error?: string; status?: number; text?: string }>(
      "/logix/fetch", { email: cred.email, password: cred.password, kind: "tickets" }
    )
    if (!relay.ok) return NextResponse.json({ error: relay.error || "Login Logix gagal" }, { status: 401 })

    const text = relay.text || ""
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      // Server ini (CodeIgniter, display_errors on) kadang nyelipin HTML
      // PHP notice/warning SEBELUM JSON asli yang tetap dikirim di
      // belakangnya. Coba cari titik mulai JSON DataTables-nya ('{"draw"')
      // dan parse dari situ, sebelum benar-benar nyerah.
      const jsonStart = text.indexOf('{"draw"')
      if (jsonStart !== -1) {
        try { json = JSON.parse(text.slice(jsonStart)) } catch { /* tetap gagal, lanjut ke error di bawah */ }
      }
      if (json === undefined) {
        return NextResponse.json({
          error: "Respons tiket bukan JSON — sesi Logix mungkin tidak valid atau format request perlu disesuaikan.",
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
