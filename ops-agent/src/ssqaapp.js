// Relay buat "All About Fileset" (ss-qa-app.mayora.co.id/web-fileset) --
// SAMA pola kayak Logix sebelumnya: situs ini reachable dari WiFi/
// internet biasa (dikonfirmasi user), TAPI connect timeout
// (UND_ERR_CONNECT_TIMEOUT) kalau dipanggil langsung dari IP datacenter
// Vercel -- dikonfirmasi dari tes LIVE di Vercel (bukan asumsi). Jadi
// tetap butuh relay lewat ops-agent (jalan di jaringan kantor), BUKAN
// dipanggil langsung dari Vercel.
//
// Endpoint-endpoint di bawah ditemukan dari capture DevTools Network
// user langsung (bukan tebakan):
//  - POST /api/auth/login   body {group,password} -> {ok,group,role}
//    (set-cookie session, dipakai di request berikutnya)
//  - POST /api/crypt/extract7z  body {base64:"<isi file .7z, base64>"}
//    -> {ok,name,text,mode,count} -- STATELESS soal filenya: terima isi
//    file apa adanya, BUKAN nunjuk ke file yang udah ada di "Bank"
//    mereka. Artinya kita CUMA butuh endpoint ini (+ login), nggak
//    perlu replikasi fitur Bank/tree ataupun Run Query (yang connect ke
//    database tiap VM distributor) -- scope sengaja dipersempit segini
//    (diminta user).
const SSQAAPP_BASE = "https://ss-qa-app.mayora.co.id/web-fileset"

function readSetCookies(res) {
  if (typeof res.headers.getSetCookie === "function") return res.headers.getSetCookie()
  const raw = res.headers.get("set-cookie")
  return raw ? [raw] : []
}
function mergeCookies(jar, setCookies) {
  for (const c of setCookies) {
    const pair = c.split(";")[0]
    const eq = pair.indexOf("=")
    if (eq === -1) continue
    jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim())
  }
}
function cookieHeader(jar) {
  return Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join("; ")
}

async function loginSsQaApp(group, password) {
  const jar = new Map()
  const res = await fetch(`${SSQAAPP_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ group, password }),
  })
  mergeCookies(jar, readSetCookies(res))
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.ok) throw new Error(`Login All About Fileset gagal (HTTP ${res.status}): ${data.error || "cek group/password di .env ops-agent"}`)
  return jar
}

// base64 = isi file .7z mentah (apa adanya, BELUM diapa-apain) encoded
// base64 -- dikirim langsung dari dashboard (lihat
// src/app/api/fileset-verify/decrypt/route.ts), agent cuma nerusin.
export async function decryptFileset(base64) {
  const group = process.env.SSQAAPP_GROUP
  const password = process.env.SSQAAPP_PASSWORD
  if (!group || !password) throw new Error("SSQAAPP_GROUP / SSQAAPP_PASSWORD belum di-set di .env ops-agent (lihat README.md)")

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
