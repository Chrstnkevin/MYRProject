// Relay buat Logix (phi.logix.my.id) -- SAMA MASALAHNYA kayak VM PHI
// (lihat ssh.js/config.js): server Logix nge-reset (ECONNRESET) koneksi
// dari IP datacenter Vercel 100% dari waktu, tapi aman dari jaringan
// "biasa" (rumah/kantor, termasuk mesin yang jalanin ops-agent ini) --
// khas WAF yang nge-block range IP cloud provider. Jadi bagian login+
// fetch-nya DIPINDAH ke sini (jalan dari IP yang nggak diblokir), Vercel
// cuma nerusin lewat callAgent (lihat src/lib/phiDebugAgent.ts).
//
// BEDA dari target VM PHI: kredensial Logix TIDAK disimpan lokal di
// agent (nggak ada entri di config/targets.json) -- udah ada di tabel
// Supabase `logix_credentials` yang DIAKSES VERCEL (host Supabase nggak
// diblokir, cuma Logix doang), jadi Vercel yang kirim email/password per
// request ke endpoint /logix/fetch di bawah, nggak perlu disimpen dobel.
const LOGIX_BASE = "https://phi.logix.my.id"

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
}

const TRANSIENT_ERROR_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENOTFOUND"])

async function fetchWithRetry(url, init = {}, retries = 2) {
  const headers = { ...BROWSER_HEADERS, ...(init.headers || {}) }
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, { ...init, headers })
    } catch (e) {
      lastErr = e
      const code = e?.cause?.code
      if (attempt < retries && code && TRANSIENT_ERROR_CODES.has(code)) {
        await new Promise(r => setTimeout(r, 400 * (attempt + 1)))
        continue
      }
      throw e
    }
  }
  throw lastErr
}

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

async function loginToLogix(email, password) {
  const jar = new Map()
  const loginPageRes = await fetchWithRetry(`${LOGIX_BASE}/LogAuth`, { redirect: "manual" })
  mergeCookies(jar, readSetCookies(loginPageRes))
  const loginRes = await fetchWithRetry(`${LOGIX_BASE}/LogAuth`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(jar.size ? { Cookie: cookieHeader(jar) } : {}),
    },
    body: new URLSearchParams({ email, password, token: "" }).toString(),
    redirect: "manual",
  })
  mergeCookies(jar, readSetCookies(loginRes))
  return jar
}

// Urutan & nama field ini HARUS sama persis dengan yang dulu ada di
// src/app/api/logix-tickets{,-sla}/route.ts (Vercel) -- dipindah apa
// adanya, bukan ditebak ulang (lihat komentar asal di route.ts lama
// soal kenapa columns[] wajib ada & kenapa order[] sengaja TIDAK dikirim).
const TICKET_FIELDS = [
  "no_ticket", "judul_ticket", "tipe_ticket", "description_ticket",
  "id_user", "nm_user", "email_user", "nm_subdist",
  "id_tas_cover", "nm_tas_cover", "id_tas", "nm_tas",
  "id_br", "nm_br", "id_dev", "nm_dev",
  "id_aplikasi", "nm_aplikasi", "id_kategori", "nm_kategori",
  "id_sub_kategori", "nm_sub_kategori", "id_status", "nm_status",
  "id_severity", "nm_severity", "date_created", "date_updated",
  "user_created", "user_updated", "action",
]
const SLA_FIELDS = [
  "nomor_ticket", "nm_user", "ticket_dibuat", "id_superior",
  "nm_tas_cover", "nm_tas", "ticket_direspon_apps", "respon_apps",
  "nm_br", "ticket_direspon_br", "respon_br",
  "nm_dev", "ticket_direspon_dev", "respon_dev",
  "status", "user_close_ticket", "ticket_diselesaikan", "lama_ticket",
]

function dataTablesBody(fields) {
  const params = new URLSearchParams()
  params.set("draw", "1")
  params.set("start", "0")
  params.set("length", "5000")
  params.set("search[value]", "")
  params.set("search[regex]", "false")
  fields.forEach((field, i) => {
    params.set(`columns[${i}][data]`, field)
    params.set(`columns[${i}][name]`, "")
    params.set(`columns[${i}][searchable]`, "true")
    params.set(`columns[${i}][orderable]`, field === "action" ? "false" : "true")
    params.set(`columns[${i}][search][value]`, "")
    params.set(`columns[${i}][search][regex]`, "false")
  })
  return params.toString()
}

// kind: "tickets" (/ticketing/json) | "sla" (/ticketing/json1) -- balikin
// {status, text} MENTAH, biar logic parse JSON-dengan-fallback-PHP-notice
// yang udah ada di route.ts Vercel TETAP di sana (nggak diduplikat di sini).
export async function fetchLogixData(email, password, kind) {
  const jar = await loginToLogix(email, password)
  if (!jar.has("ci_session")) {
    return { ok: false, error: 'Login Logix gagal — cek email/password di "Kelola Kredensial".' }
  }
  const path = kind === "sla" ? "/ticketing/json1" : "/ticketing/json"
  const fields = kind === "sla" ? SLA_FIELDS : TICKET_FIELDS
  const res = await fetchWithRetry(`${LOGIX_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      Cookie: cookieHeader(jar),
    },
    body: dataTablesBody(fields),
  })
  const text = await res.text()
  return { ok: true, status: res.status, text }
}
