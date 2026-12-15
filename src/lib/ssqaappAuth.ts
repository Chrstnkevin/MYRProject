// Login + extract7z ke "All About Fileset" (ss-qa-app.mayora.co.id/
// web-fileset) -- dipanggil LANGSUNG dari server Vercel (bukan lewat
// ops-agent) karena situs ini TERNYATA reachable dari jaringan luar
// (dikonfirmasi user), beda dari VM PHI yang VPN-only. CORS juga nggak
// relevan di sini -- itu aturan BROWSER, bukan server-ke-server.
//
// Endpoint ditemukan dari capture DevTools Network user langsung:
//  - POST /api/auth/login        {group,password} -> {ok,group,role} + set-cookie session
//  - POST /api/crypt/extract7z   {base64:"<isi file .7z>"} -> {ok,name,text,mode,count}
//    STATELESS soal filenya -- terima isi file apa adanya, nggak perlu
//    file itu ada di "Bank" mereka.
const SSQAAPP_BASE = "https://ss-qa-app.mayora.co.id/web-fileset"

function readSetCookies(res: Response): string[] {
  const h = res.headers as unknown as { getSetCookie?: () => string[] }
  if (typeof h.getSetCookie === "function") return h.getSetCookie()
  const raw = res.headers.get("set-cookie")
  return raw ? [raw] : []
}
function mergeCookies(jar: Map<string, string>, setCookies: string[]) {
  for (const c of setCookies) {
    const pair = c.split(";")[0]
    const eq = pair.indexOf("=")
    if (eq === -1) continue
    jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim())
  }
}
function cookieHeader(jar: Map<string, string>): string {
  return Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join("; ")
}

async function loginSsQaApp(group: string, password: string): Promise<Map<string, string>> {
  const jar = new Map<string, string>()
  const res = await fetch(`${SSQAAPP_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ group, password }),
  })
  mergeCookies(jar, readSetCookies(res))
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.ok) throw new Error(`Login All About Fileset gagal (HTTP ${res.status}): ${data.error || "cek SSQAAPP_GROUP/SSQAAPP_PASSWORD di env Vercel"}`)
  return jar
}

// "fetch failed" dari undici itu cuma pesan pembungkus -- alasan aslinya
// (DNS gagal, koneksi direset/ditolak, timeout, sertifikat SSL, dst) ada
// di e.cause. Tanpa ini cuma keliatan "fetch failed" doang (nggak
// informatif, kejadian nyata -- user lapor pesan itu doang).
export function describeFetchError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  const cause = e instanceof Error && e.cause ? String((e.cause as { message?: string; code?: string }).code || e.cause) : undefined
  return `${msg}${cause ? ` (cause: ${cause})` : ""}`
}

export interface DecryptedFileset { name: string; text: string; mode: string; count: number }

export async function decryptFileset(base64: string): Promise<DecryptedFileset> {
  const group = process.env.SSQAAPP_GROUP
  const password = process.env.SSQAAPP_PASSWORD
  if (!group || !password) throw new Error("SSQAAPP_GROUP / SSQAAPP_PASSWORD belum di-set di env var Vercel")

  const jar = await loginSsQaApp(group, password)
  const res = await fetch(`${SSQAAPP_BASE}/api/crypt/extract7z`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader(jar) },
    body: JSON.stringify({ base64 }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.ok) throw new Error(data.error || `extract7z gagal (HTTP ${res.status})`)
  return { name: data.name, text: data.text, mode: data.mode, count: data.count }
}
