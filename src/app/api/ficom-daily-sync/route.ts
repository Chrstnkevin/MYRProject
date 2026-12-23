import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"

// Sync "KPI Harian Ficom": snapshot harian KPI tab Main dashboard Ficom
// (STT/OMSET, MCP/CBCOVER, AO/OA, dst), menggantikan screenshot manual
// tiap hari. Endpoint-nya sama dengan yang dipanggil web Ficom:
//   GET api/dashboard/treeChange?superiorId=<SD>&updDate=YYYY-MM-DD
// Satu call balikin SEMUA metric (13 baris) buat 1 tanggal.
//
// Akun login = akun posisi "SD" di Master Data → Ficom Password (sama
// dengan mpp-health-sync/omzet-phi-sync). user_login SD (mis. WF6001)
// sekaligus dipakai sebagai superiorId.
export const maxDuration = 60

const FICOM_BASE = "https://ficom-phi.mayora.co.id/web/phi"
// Data Ficom = distributor Filipina, jadi "hari ini" dihitung pakai jam
// Manila (Vercel jalan di UTC).
const TIMEZONE = "Asia/Manila"
const MAX_DAYS = 62
const CONCURRENCY = 4

interface TreeChangeData {
  empId: string | null; empName: string | null; keterangan: string
  target: number | null; nilai: number | null; persen: number | null
  empType: number | null; flag: string | null
}
interface TreeChangeNode { data: TreeChangeData | null; children?: TreeChangeNode[]; leaf?: boolean }

function todayIn(tz: string): string {
  // en-CA → format YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
}

function shiftDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

async function ficomLogin(username: string, password: string): Promise<string> {
  const res = await fetch(`${FICOM_BASE}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  })
  if (!res.ok) throw new Error(`Login Ficom gagal (HTTP ${res.status}). Cek akun SD di Master Data → Ficom Password`)
  const data = await res.json()
  if (!data?.token) throw new Error("Login Ficom gagal: response tidak ada token")
  return data.token as string
}

async function fetchTreeChange(token: string, superiorId: string, date: string): Promise<TreeChangeNode[]> {
  const url = `${FICOM_BASE}/api/dashboard/treeChange?superiorId=${encodeURIComponent(superiorId)}&updDate=${date}`
  const get = () => fetch(url, { headers: { Authorization: `F1C0m ${token}` }, cache: "no-store" })
  let res = await get()
  // Ficom sesekali balikin HTTP 500 sesaat untuk satu tanggal (kejadian
  // nyata saat backfill 2026-12-02), jadi 5xx dicoba ulang sekali.
  if (res.status >= 500) {
    await new Promise(r => setTimeout(r, 1500))
    res = await get()
  }
  if (!res.ok) throw new Error(`treeChange ${date} gagal (HTTP ${res.status})`)
  const json = await res.json()
  return Array.isArray(json) ? json : []
}

// children saat ini selalu [] di response treeChange, tapi tetap di-flatten
// rekursif biar kalau Ficom suatu saat ngisi children, datanya ikut tersimpan.
function flatten(nodes: TreeChangeNode[], out: TreeChangeData[] = []): TreeChangeData[] {
  for (const n of nodes) {
    if (n?.data?.keterangan) out.push(n.data)
    if (n?.children?.length) flatten(n.children, out)
  }
  return out
}

async function runSync(dates: string[]) {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)

  const { data: sdCred, error: credErr } = await supabase
    .from("ficom_passwords")
    .select("user_login,password")
    .eq("position", "SD")
    .limit(1)
    .maybeSingle()
  if (credErr) return NextResponse.json({ error: `Gagal ambil kredensial: ${credErr.message}` }, { status: 500 })
  if (!sdCred?.user_login || !sdCred?.password) {
    return NextResponse.json({ error: 'Belum ada akun posisi "SD" di Master Data → Ficom Password' }, { status: 400 })
  }

  let token: string
  try {
    token = await ficomLogin(sdCred.user_login, sdCred.password)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }

  const superiorId = sdCred.user_login
  const results: { date: string; rows: number; error?: string }[] = []
  const now = new Date().toISOString()

  // Concurrency terbatas (bukan Promise.all penuh) biar backfill banyak hari
  // tidak dianggap serangan oleh server Ficom.
  const queue = [...dates]
  async function worker() {
    while (queue.length) {
      const date = queue.shift()!
      try {
        const items = flatten(await fetchTreeChange(token, superiorId, date))
        if (items.length === 0) { results.push({ date, rows: 0, error: "Ficom tidak mengembalikan data" }); continue }
        // Dedup per (emp_id, keterangan): upsert Postgres menolak 2 baris
        // dengan conflict key yang sama dalam 1 statement.
        const byKey = new Map<string, Record<string, unknown>>()
        for (const d of items) {
          const empId = d.empId || superiorId
          byKey.set(`${empId}|${d.keterangan}`, {
            snapshot_date: date, emp_id: empId, emp_name: d.empName,
            keterangan: d.keterangan, target: d.target, nilai: d.nilai, persen: d.persen,
            synced_at: now,
          })
        }
        const { error } = await supabase.from("ficom_kpi_daily")
          .upsert([...byKey.values()], { onConflict: "snapshot_date,emp_id,keterangan" })
        if (error) throw new Error(`Simpan ${date}: ${error.message}`)
        results.push({ date, rows: byKey.size })
      } catch (e) {
        results.push({ date, rows: 0, error: e instanceof Error ? e.message : String(e) })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, dates.length) }, worker))

  results.sort((a, b) => a.date.localeCompare(b.date))
  const ok = results.filter(r => !r.error).length
  return NextResponse.json({ success: ok > 0, superiorId, ok, failed: results.length - ok, results, syncedAt: now },
    { status: ok > 0 ? 200 : 502 })
}

// Dipanggil Vercel Cron (vercel.json), sekali sehari. Tarik hari ini, plus
// tarik ulang kemarin: kalau data kemarin masih bertambah setelah snapshot
// kemarin malam (EDI telat masuk), angkanya ikut terkoreksi.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const today = todayIn(TIMEZONE)
  return runSync([shiftDate(today, -1), today])
}

// Dipanggil tombol di halaman KPI Harian Ficom.
// Body (opsional): { date?: "YYYY-MM-DD", days?: number }
//   → tarik `days` hari berturut-turut yang berakhir di `date`.
//   Default: hari ini saja.
export async function POST(req: NextRequest) {
  let body: { date?: string; days?: number } = {}
  try { body = await req.json() } catch { /* body kosong = default */ }

  const today = todayIn(TIMEZONE)
  const end = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : today
  if (end > today) return NextResponse.json({ error: "Tanggal tidak boleh melebihi hari ini" }, { status: 400 })
  const days = Math.min(Math.max(Math.floor(Number(body.days) || 1), 1), MAX_DAYS)

  const dates = Array.from({ length: days }, (_, i) => shiftDate(end, -(days - 1 - i)))
  return runSync(dates)
}
