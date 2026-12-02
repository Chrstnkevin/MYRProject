"use client"
// PATH: src/app/dashboard/omzet-phi/page.tsx

import { useEffect, useState } from "react"
import dynamic from "next/dynamic"
import {
  ComposedChart, Bar, AreaChart, Area, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend, PieChart, Pie, Cell,
} from "recharts"
import { supabase } from "@/lib/supabase"
import { ZONE_LABELS, ZONE_COLORS, type ZoneStat } from "@/components/charts/PhilippinesMap3D"

const ZONES_FOR_MAP = ["GMA", "NOL", "SOL", "VIS", "MIN"] as const

// WebGL (react-three-fiber) nggak bisa di-render di server — WAJIB
// dynamic import ssr:false, kalau nggak Next.js bakal error pas build
// ("window is not defined" dkk).
const PhilippinesMap3D = dynamic(() => import("@/components/charts/PhilippinesMap3D"), { ssr: false, loading: () => <div style={{ height: 420, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text3)", fontSize: 12, background: "var(--surface2)", borderRadius: 12 }}>Memuat peta 3D...</div> })

interface SnapshotRow {
  id: string
  period_month: string // 'YYYY-MM'
  distributor_id: string
  distributor_nm: string | null
  kota: string | null
  rsm_name: string | null  // ADM
  grsm_name: string | null // RDM
  nilai_omset: number | null
  target_omset: number | null
  perc_omset: number | null
  // cbcover/oa — dari respons EDI200001 yang SAMA, dipakai buat Ringkasan
  // Tahunan (diminta user: live dari EDI, bukan upload manual). "oa" baru
  // disimpan sync-nya mulai migration 20261201_omzet_phi_nilai_oa.sql,
  // jadi baris LAMA (sebelum itu) nilai_oa-nya bakal null — wajar.
  nilai_cbcover: number | null
  nilai_oa: number | null
  synced_at: string
}
interface MasterRow { adp_code: number; region_name: string }
interface FicomLiteRef { period_month: string; target: number; value: number }

const MONTH_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]

function monthLabel(periodMonth: string): string {
  const [y, m] = periodMonth.split("-")
  return `${MONTH_ID[Number(m) - 1]} ${y}`
}

interface YearlyAgg {
  distributorId: string
  adpName: string
  city: string | null
  sttPrev: number    // sum nilai_omset bulan2 tahun lalu yang kebaca
  sttCurrent: number // sum nilai_omset bulan2 tahun ini yang kebaca
  targetCurrent: number
  cbTotal: number    // nilai_cbcover bulan TERAKHIR yang kebaca (status, bukan akumulasi)
  mtdOa: number      // nilai_oa bulan TERAKHIR
  achievement: number | null
  growth: number | null
}

// Ringkasan Tahunan — LIVE dari omzet_phi_snapshot yang udah ke-sync per
// bulan (diminta user: jangan upload Excel, tarik langsung dari EDI Omzet
// Dashboard). "STT" di sini DIAMBIL SEBAGAI nilai_omset (sama field yang
// dipakai KPI "Total Omset (EDI)" di atas) dijumlah per tahun, sesuai
// instruksi user eksplisit. cbTotal/mtdOa diambil dari bulan PALING BARU
// yang ada datanya (status terkini, bukan dijumlah — itu metrik cakupan/
// outlet aktif, bukan nilai transaksi yang akumulatif per bulan).
function aggregateYearly(allRows: SnapshotRow[], year: number): YearlyAgg[] {
  const byAdp = new Map<string, { name: string; city: string | null; sttPrev: number; sttCurrent: number; targetCurrent: number; latestCb: number; latestOa: number; latestPeriod: string }>()
  for (const r of allRows) {
    const y = Number(r.period_month.slice(0, 4))
    if (y !== year && y !== year - 1) continue
    let entry = byAdp.get(r.distributor_id)
    if (!entry) {
      entry = { name: r.distributor_nm || r.distributor_id, city: r.kota, sttPrev: 0, sttCurrent: 0, targetCurrent: 0, latestCb: 0, latestOa: 0, latestPeriod: "" }
      byAdp.set(r.distributor_id, entry)
    }
    if (y === year) {
      entry.sttCurrent += r.nilai_omset || 0
      entry.targetCurrent += r.target_omset || 0
      if (r.period_month >= entry.latestPeriod) {
        entry.latestPeriod = r.period_month
        entry.latestCb = r.nilai_cbcover || 0
        entry.latestOa = r.nilai_oa || 0
      }
    } else {
      entry.sttPrev += r.nilai_omset || 0
    }
  }
  return Array.from(byAdp.entries())
    .map(([distributorId, e]) => ({
      distributorId, adpName: e.name, city: e.city,
      sttPrev: e.sttPrev, sttCurrent: e.sttCurrent, targetCurrent: e.targetCurrent,
      cbTotal: e.latestCb, mtdOa: e.latestOa,
      achievement: e.targetCurrent > 0 ? (e.sttCurrent / e.targetCurrent) * 100 : null,
      growth: e.sttPrev > 0 ? ((e.sttCurrent - e.sttPrev) / e.sttPrev) * 100 : null,
    }))
    .filter(a => a.sttCurrent > 0 || a.sttPrev > 0)
}
// Data ini Filipina (ADP/EDI PHI), satuannya Peso bukan Rupiah — walau
// kodenya masih nyebut "Rp" di beberapa nama variabel lama, simbol yang
// ditampilkan ke user di sini sudah Peso (₱).
function fmtPeso(n: number): string {
  return "₱" + Math.round(n).toLocaleString("en-PH")
}
function fmtPct(n: number): string {
  return `${n.toFixed(1)}%`
}
// Format ringkas buat label sumbu chart — pilih satuan (rb/jt/M) sesuai
// besar angkanya sendiri, soalnya omset per ADP vs total nasional bisa
// beda jauh ordernya (sebelumnya dipaksa /1 juta semua, jadi kebaca "0jt"
// kalau angkanya di bawah situ).
function fmtCompact(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}M`
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}jt`
  if (abs >= 1_000) return `${(n / 1_000).toFixed(0)}rb`
  return String(Math.round(n))
}

// Export CSV — dibuka langsung di Excel (koma pemisah kolom standar,
// dikasih BOM ﻿ di depan biar Excel baca karakter ₱/non-ASCII
// dengan benar, nggak perlu library tambahan).
function toCSV(headers: string[], rows: (string | number)[][]): string {
  const esc = (v: string | number) => {
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [headers.map(esc).join(","), ...rows.map(r => r.map(esc).join(","))]
  return "﻿" + lines.join("\n")
}
// Gauge radial kecil buat % Achievement — ganti angka polos (diminta
// user: kurangi tulisan, perbanyak chart). Ring terisi penuh pas 100%+.
function Gauge({ pct, color, size = 52 }: { pct: number; color: string; size?: number }) {
  const r = (size - 8) / 2
  const c = 2 * Math.PI * r
  const frac = Math.max(0, Math.min(pct / 100, 1))
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink: 0 }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface2)" strokeWidth={6} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={6} strokeDasharray={c} strokeDashoffset={c * (1 - frac)} strokeLinecap="round" transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: "stroke-dashoffset 0.5s ease" }} />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fontSize={size * 0.24} fontWeight={800} fill={color}>{Math.round(pct)}%</text>
    </svg>
  )
}

function downloadCSV(filename: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export default function OmzetPhiPage() {
  // Popup "info sumber data" (diminta user: tombol kecil biar web tetap
  // clean, bukan teks panjang nempel permanen di halaman).
  const [sourceInfoOpen, setSourceInfoOpen] = useState(false)
  const [rows, setRows] = useState<SnapshotRow[]>([])
  const [master, setMaster] = useState<MasterRow[]>([])
  const [ficomLiteRefs, setFicomLiteRefs] = useState<FicomLiteRef[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")

  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState("")
  const [backfilling, setBackfilling] = useState(false)
  const [backfillMsg, setBackfillMsg] = useState("")

  // Periode yang lagi ditampilkan di Pareto/Top10/Top3 — default ke bulan
  // terakhir, tapi user bisa pilih bulan lain (mis. bulan lalu yang udah
  // full sebulan, bukan bulan berjalan yang baru jalan beberapa hari jadi
  // omset-nya masih kecil/kosong).
  const [selectedPeriod, setSelectedPeriod] = useState<string | null>(null)

  // Ringkasan Tahunan sekarang LIVE dari omzet_phi_snapshot yang udah
  // ke-sync per bulan (diminta user: jangan upload Excel, tarik aja dari
  // EDI Omzet Dashboard) — tinggal pilih tahun mana yang mau dilihat,
  // nggak butuh state/upload terpisah lagi. Lihat derivasi "yearly*" di
  // bawah render.
  const [selectedYearlyYear, setSelectedYearlyYear] = useState<number | null>(null)
  const [selectedMapZone, setSelectedMapZone] = useState<string | null>(null)

  useEffect(() => { loadData() }, [])

  async function loadData() {
    setLoading(true)
    setLoadError("")
    const [snapRes, masterRes, ficomLiteRes] = await Promise.all([
      supabase.from("omzet_phi_snapshot").select("*").order("period_month", { ascending: true }),
      supabase.from("master_data_adp").select("adp_code,region_name"),
      supabase.from("omzet_phi_ficomlite_ref").select("*"),
    ])
    if (snapRes.error) setLoadError(snapRes.error.message)
    else setRows((snapRes.data || []) as SnapshotRow[])
    if (masterRes.data) setMaster(masterRes.data as MasterRow[])
    if (ficomLiteRes.data) setFicomLiteRefs(ficomLiteRes.data as FicomLiteRef[])
    setLoading(false)
  }

  async function handleSync() {
    setSyncing(true); setSyncMsg("")
    try {
      const res = await fetch("/api/omzet-phi-sync", { method: "POST" })
      // Baca sebagai teks dulu, baru parse — kalau Vercel motong/crash di
      // level platform (timeout dsb), body-nya halaman error Vercel
      // ("An error occurred...") bukan JSON dari route kita, bikin
      // JSON.parse mentah error (lihat juga handleBackfill di bawah).
      const text = await res.text()
      let data: { error?: string; results?: { rows: number }[] }
      try { data = JSON.parse(text) } catch {
        throw new Error(`Respons bukan JSON (kemungkinan koneksi ke Ficom putus/timeout) — HTTP ${res.status}. Coba klik Sync lagi.`)
      }
      if (!res.ok) throw new Error(data.error || "Sync gagal")
      const rowsCount = (data.results || []).reduce((s: number, r: { rows: number }) => s + r.rows, 0)
      setSyncMsg(`✅ Sync selesai — ${rowsCount} ADP ter-update untuk periode berjalan`)
      await loadData()
    } catch (e) {
      setSyncMsg("❌ " + (e instanceof Error ? e.message : String(e)))
    }
    setSyncing(false)
  }

  async function handleBackfill() {
    setBackfilling(true); setBackfillMsg("")
    try {
      const res = await fetch("/api/omzet-phi-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backfill: true }),
      })
      // Tarik histori Januari s/d bulan ini sekuensial ke Ficom — bisa makan
      // waktu lama, jadi baca respons sebagai teks dulu baru parse JSON (biar
      // nggak crash kalau dev server sempat balikin HTML di tengah jalan).
      // Bulan yang sudah berhasil tetap kesimpen di DB (diupsert per bulan).
      const text = await res.text()
      let data: { error?: string; results?: { periodMonth: string; rows: number }[] }
      try { data = JSON.parse(text) } catch {
        throw new Error(`Respons bukan JSON (kemungkinan koneksi putus di tengah tarik data) — HTTP ${res.status}. Bulan yang sudah berhasil tetap kesimpen, coba klik lagi buat lanjutin.`)
      }
      if (!res.ok) throw new Error(data.error || "Tarik histori gagal")
      setBackfillMsg(`✅ Tarik histori selesai — ${data.results?.length || 0} bulan ter-update`)
      await loadData()
    } catch (e) {
      setBackfillMsg("❌ " + (e instanceof Error ? e.message : String(e)))
    }
    setBackfilling(false)
  }

  function handleExport() {
    if (!activePeriod) return
    const headers = ["ADP", "Kota", "Wilayah", "RDM", "ADM", "Omset", "Target", "% Achievement"]
    const rowsData = activeRows
      .slice()
      .sort((a, b) => (b.nilai_omset || 0) - (a.nilai_omset || 0))
      .map(r => [
        r.distributor_nm || r.distributor_id,
        r.kota || "",
        masterMap.get(String(r.distributor_id)) || "Lainnya",
        r.grsm_name || "",
        r.rsm_name || "",
        r.nilai_omset || 0,
        r.target_omset || 0,
        r.perc_omset != null ? r.perc_omset : "",
      ])
    downloadCSV(`omzet-phi-${activePeriod}.csv`, toCSV(headers, rowsData))
  }

  const periods = Array.from(new Set(rows.map(r => r.period_month))).sort()
  const latestPeriod = periods[periods.length - 1] || null
  // Fallback ke bulan terakhir kalau belum pilih apa-apa, atau pilihan lama
  // sudah tidak ada lagi di data (mis. abis refresh).
  const activePeriod = (selectedPeriod && periods.includes(selectedPeriod)) ? selectedPeriod : latestPeriod
  const activeRows = activePeriod ? rows.filter(r => r.period_month === activePeriod) : []

  const totalOmsetActive = activeRows.reduce((s, r) => s + (r.nilai_omset || 0), 0)
  const totalTargetActive = activeRows.reduce((s, r) => s + (r.target_omset || 0), 0)
  const pctAchievement = totalTargetActive > 0 ? (totalOmsetActive / totalTargetActive) * 100 : 0
  const ficomRef = activePeriod ? (ficomLiteRefs.find(f => f.period_month === activePeriod) || null) : null
  const selisihOmsetFicomLite = ficomRef ? totalOmsetActive - ficomRef.value : null

  // Pareto nasional (ADP di-sort desc by omset) + garis kumulatif % —
  // dihitung dari periode yang lagi dipilih (dropdown), bukan rata-rata.
  const paretoData = (() => {
    const sorted = [...activeRows].sort((a, b) => (b.nilai_omset || 0) - (a.nilai_omset || 0))
    return sorted.map(r => ({
      name: r.distributor_nm || r.distributor_id,
      omset: r.nilai_omset || 0,
    }))
  })()
  // Insight Pareto versi kalimat (bukan grafik) — jumlah ADP teratas yang
  // kumulatif omset-nya udah nembus 80%, ini jauh lebih gampang dipahami
  // daripada baca garis kumulatif di chart (user masih bingung itu garis
  // "kumulatif" dikira "rata-rata").
  const pareto80Count = (() => {
    let cum = 0
    for (let i = 0; i < paretoData.length; i++) {
      cum += paretoData[i].omset
      if (totalOmsetActive > 0 && cum / totalOmsetActive >= 0.8) return i + 1
    }
    return paretoData.length
  })()

  // Breakdown per wilayah — join distributor_id ke master_data_adp.adp_code
  // (dikonfirmasi pola yang sama kayak Data Transfer: dibandingkan sebagai
  // string, adp_code numeric tapi distributor_id di EDI string). "Lainnya"
  // = ADP yang distributor_id-nya TIDAK ketemu di master_data_adp (belum
  // ke-maintain region_name-nya di Master Data) — bukan wilayah asli,
  // melainkan bucket "nggak ke-mapping".
  const masterMap = new Map(master.map(m => [String(m.adp_code), m.region_name]))
  const wilayahBreakdown = (() => {
    const byWilayah = new Map<string, SnapshotRow[]>()
    for (const r of activeRows) {
      const wilayah = masterMap.get(String(r.distributor_id)) || "Lainnya"
      if (!byWilayah.has(wilayah)) byWilayah.set(wilayah, [])
      byWilayah.get(wilayah)!.push(r)
    }
    return Array.from(byWilayah.entries())
      .map(([wilayah, list]) => ({
        wilayah,
        total: list.reduce((s, r) => s + (r.nilai_omset || 0), 0),
        all: [...list].sort((a, b) => (b.nilai_omset || 0) - (a.nilai_omset || 0)),
      }))
      .sort((a, b) => b.total - a.total)
  })()

  // Trend bulanan Jan s/d bulan ini (SELALU semua bulan, terlepas dari
  // dropdown di atas) — PENTING: angka bulan lampau didapat dari V06
  // "Maks Date" diisi tanggal akhir bulan itu, TEKNIK INI BELUM
  // TERVALIDASI. Kalau tiap bulan keliatan SAMA PERSIS (flat), berarti
  // Ficom tidak beneran ngitung ulang berdasarkan V06 historis.
  const trendData = periods.map(pm => {
    const list = rows.filter(r => r.period_month === pm)
    const omset = list.reduce((s, r) => s + (r.nilai_omset || 0), 0)
    const target = list.reduce((s, r) => s + (r.target_omset || 0), 0)
    return {
      periodMonth: pm,
      label: monthLabel(pm),
      omset,
      target,
      pct: target > 0 ? (omset / target) * 100 : 0,
      adpCount: list.length,
    }
  })

  // ── Derivasi Ringkasan Tahunan (LIVE, lihat aggregateYearly) ──
  // Redesign total (diminta user, versi sebelumnya masih bingungin):
  // - Kartu KPI disederhanakan, perbandingan ke tahun lalu (belum tentu
  //   akurat krn backfill 2025 masih baru) DIPINDAH keluar dari headline,
  //   cuma muncul di tabel/breakdown buat yang mau lihat detail.
  // - Chart "Growth YoY per ADP" DIHAPUS total (diminta user, terlalu
  //   banyak noise dari ADP yang datanya sendiri-sendiri kecil) — diganti
  //   breakdown per WILAYAH yang jauh lebih stabil (banyak ADP digabung,
  //   outlier 1-2 ADP nggak terlalu mengguncang).
  // - Semua ADP ditampilin (bukan cuma 10) dalam bentuk TABEL (nama kebaca
  //   langsung, nggak perlu hover) — pola sama kayak tabel "Semua ADP"
  //   di bagian bulanan atas yang sudah disukai user.
  const yearlyYears = Array.from(new Set(rows.map(r => Number(r.period_month.slice(0, 4))))).sort((a, b) => b - a)
  const activeYearlyYear = (selectedYearlyYear && yearlyYears.includes(selectedYearlyYear)) ? selectedYearlyYear : yearlyYears[0] || null
  const activeYearlyRows = activeYearlyYear ? aggregateYearly(rows, activeYearlyYear) : []
  const yearlySttCurrentTotal = activeYearlyRows.reduce((s, r) => s + r.sttCurrent, 0)
  const yearlyTargetTotal = activeYearlyRows.reduce((s, r) => s + r.targetCurrent, 0)
  const yearlyAchNasional = yearlyTargetTotal > 0 ? (yearlySttCurrentTotal / yearlyTargetTotal) * 100 : 0
  // CB (coverage outlet) / OA (outlet aktif) — angka CAKUPAN, bukan
  // transaksi, jadi dijumlah ANTAR ADP (tiap ADP beda outlet), TAPI per
  // ADP sendiri udah ambil status BULAN TERAKHIR (bukan dijumlah per
  // bulan — lihat aggregateYearly).
  const yearlyCbTotal = activeYearlyRows.reduce((s, r) => s + r.cbTotal, 0)
  const yearlyMtdOaTotal = activeYearlyRows.reduce((s, r) => s + r.mtdOa, 0)
  const yearlyOaVsCb = yearlyCbTotal > 0 ? (yearlyMtdOaTotal / yearlyCbTotal) * 100 : null

  // Tabel SEMUA ADP (bukan cuma top 10) — diurut omset tahun berjalan desc.
  const yearlyAllAdp = [...activeYearlyRows].sort((a, b) => b.sttCurrent - a.sttCurrent)

  // Berapa ADP sudah capai target (Ach >= 100%) vs belum — buat kartu
  // "ADP Capai Target" (angka polos, nggak pakai donut lagi biar
  // kartunya tetap simpel kayak diminta user).
  const yearlyAchComputed = activeYearlyRows.filter(r => r.achievement != null)
  const yearlyAchMetCount = yearlyAchComputed.filter(r => (r.achievement || 0) >= 100).length

  // Breakdown per WILAYAH (join ke master_data_adp lewat masterMap yang
  // sama dipakai bagian bulanan) — jauh lebih stabil buat lihat YoY
  // ketimbang per-ADP (puluhan ADP kecil digabung per wilayah, 1-2 ADP
  // yang datanya aneh nggak langsung bikin angka ekstrem kayak sebelumnya).
  const YEARLY_WILAYAH_COLORS = ["#16A34A", "#0369A1", "#7C3AED", "#DC2626", "#F59E0B", "#0891B2", "#DB2777"]
  const yearlyWilayahBreakdown = (() => {
    const byWilayah = new Map<string, { current: number; prev: number; target: number }>()
    for (const r of activeYearlyRows) {
      const wilayah = masterMap.get(r.distributorId) || "Lainnya"
      const e = byWilayah.get(wilayah) || { current: 0, prev: 0, target: 0 }
      e.current += r.sttCurrent
      e.prev += r.sttPrev
      e.target += r.targetCurrent
      byWilayah.set(wilayah, e)
    }
    return Array.from(byWilayah.entries())
      .map(([wilayah, e]) => ({
        wilayah, current: e.current, prev: e.prev, target: e.target,
        growth: e.prev > 0 ? ((e.current - e.prev) / e.prev) * 100 : null,
        achievement: e.target > 0 ? (e.current / e.target) * 100 : null,
      }))
      .sort((a, b) => b.current - a.current)
  })()
  const yearlyWilayahPieData = yearlyWilayahBreakdown.map((w, i) => ({ name: w.wilayah, value: w.current, color: YEARLY_WILAYAH_COLORS[i % YEARLY_WILAYAH_COLORS.length] }))

  // Buat peta 3D — cuma 5 zona geografis (GMA/NOL/SOL/VIS/MIN) yang
  // punya bentuk di peta, "Lainnya" (ADP nggak ke-mapping) dibuang di sini
  // (tetap ada di pie/list wilayah di atas).
  const yearlyZoneStats: Record<string, ZoneStat> = {}
  for (const w of yearlyWilayahBreakdown) {
    if (w.wilayah in ZONE_LABELS) yearlyZoneStats[w.wilayah] = { current: w.current, prev: w.prev, growth: w.growth, achievement: w.achievement }
  }
  const selectedZoneAdp = selectedMapZone ? yearlyAllAdp.filter(r => masterMap.get(r.distributorId) === selectedMapZone) : []

  function handleYearlyExport() {
    if (!activeYearlyYear) return
    const headers = ["ADP", "Kota", `Omset ${activeYearlyYear - 1}`, `Omset ${activeYearlyYear}`, `Target ${activeYearlyYear}`, "Achievement", "Growth", "CB Total (terakhir)", "MTD OA (terakhir)"]
    const rowsData = yearlyAllAdp
      .map(r => [r.adpName, r.city || "", r.sttPrev, r.sttCurrent, r.targetCurrent, r.achievement ?? "", r.growth ?? "", r.cbTotal, r.mtdOa])
    downloadCSV(`omzet-phi-tahunan-${activeYearlyYear}.csv`, toCSV(headers, rowsData))
  }

  if (loading && rows.length === 0) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "60vh", flexDirection: "column", gap: 12 }}>
      <div style={{ width: 32, height: 32, border: "3px solid #1E3A5F", borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
      <p style={{ fontSize: 13, color: "var(--text3)" }}>Memuat data...</p>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  )

  return (
    <div style={{ padding: "20px 24px", fontFamily: "'Plus Jakarta Sans',sans-serif", background: "var(--bg)", minHeight: "100%", display: "flex", flexDirection: "column", gap: 14 }}>

      {/* Banner */}
      <div style={{ background: "linear-gradient(135deg,#166534,#16A34A)", borderRadius: 14, padding: "18px 22px", position: "relative", overflow: "hidden" }}>
        <div style={{ position: "absolute", right: -30, top: -30, width: 160, height: 160, borderRadius: "50%", background: "rgba(255,255,255,0.04)" }} />
        <div style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 42, height: 42, borderRadius: 12, background: "rgba(255,255,255,0.12)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, flexShrink: 0 }}>💰</div>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <h1 style={{ fontSize: 17, fontWeight: 800, color: "white", marginBottom: 3 }}>Omzet PHI</h1>
                <button onClick={() => setSourceInfoOpen(true)} title="Dari mana data ini berasal?"
                  style={{ width: 18, height: 18, borderRadius: "50%", border: "1px solid rgba(255,255,255,0.4)", background: "rgba(255,255,255,0.12)", color: "white", fontSize: 11, fontWeight: 800, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, fontFamily: "inherit", flexShrink: 0 }}>
                  i
                </button>
              </div>
              <p style={{ fontSize: 11, color: "rgba(255,255,255,0.6)" }}>Pareto ADP: omset vs target — {activePeriod ? `periode ${monthLabel(activePeriod)}` : "belum ada data"}</p>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {periods.length > 0 && (
              <select value={activePeriod || ""} onChange={e => setSelectedPeriod(e.target.value)}
                title="Pilih bulan buat Pareto/Top10/Top3 di bawah"
                style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.25)", background: "rgba(255,255,255,0.12)", cursor: "pointer", fontSize: 11, fontWeight: 700, color: "white", fontFamily: "inherit" }}>
                {periods.slice().reverse().map(pm => (
                  <option key={pm} value={pm} style={{ color: "#111" }}>{monthLabel(pm)}</option>
                ))}
              </select>
            )}
            <button onClick={handleSync} disabled={syncing}
              title="Login Ficom & tarik ulang omset bulan berjalan dari EDI200001"
              style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.25)", background: syncing ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.18)", cursor: syncing ? "not-allowed" : "pointer", fontSize: 11, fontWeight: 700, color: "white", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ animation: syncing ? "spin 0.8s linear infinite" : "none", display: "inline-block" }}>⚡</span> {syncing ? "Sync..." : "Sync Hari Ini"}
            </button>
            <button onClick={handleBackfill} disabled={backfilling}
              title="Tarik histori Januari tahun lalu s/d bulan ini dari Ficom (~2 tahun, sekuensial — bisa beberapa menit)"
              style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.25)", background: backfilling ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.18)", cursor: backfilling ? "not-allowed" : "pointer", fontSize: 11, fontWeight: 700, color: "white", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ animation: backfilling ? "spin 0.8s linear infinite" : "none", display: "inline-block" }}>📜</span> {backfilling ? "Tarik histori..." : "Tarik Histori dari Ficom"}
            </button>
            <button onClick={handleExport} disabled={!activePeriod}
              title="Download data ADP periode yang lagi ditampilkan sebagai CSV (buka langsung di Excel)"
              style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.25)", background: "rgba(255,255,255,0.18)", cursor: activePeriod ? "pointer" : "not-allowed", fontSize: 11, fontWeight: 700, color: "white", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 5 }}>
              📊 Export Excel
            </button>
            <button onClick={loadData} disabled={loading} style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.2)", background: "rgba(255,255,255,0.1)", cursor: "pointer", fontSize: 11, color: "white", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ animation: loading ? "spin 0.8s linear infinite" : "none", display: "inline-block" }}>↻</span> Refresh
            </button>
          </div>
        </div>
      </div>

      {syncMsg && (
        <div style={{ background: syncMsg.startsWith("✅") ? "#DCFCE7" : "#FEE2E2", border: `1px solid ${syncMsg.startsWith("✅") ? "#BBF7D0" : "#FECACA"}`, borderRadius: 8, padding: "10px 14px", fontSize: 12, color: syncMsg.startsWith("✅") ? "#166534" : "#991B1B" }}>
          {syncMsg}
        </div>
      )}
      {backfillMsg && (
        <div style={{ background: backfillMsg.startsWith("✅") ? "#DCFCE7" : "#FEE2E2", border: `1px solid ${backfillMsg.startsWith("✅") ? "#BBF7D0" : "#FECACA"}`, borderRadius: 8, padding: "10px 14px", fontSize: 12, color: backfillMsg.startsWith("✅") ? "#166534" : "#991B1B" }}>
          {backfillMsg}
        </div>
      )}
      {loadError && (
        <div style={{ background: "#FEE2E2", border: "1px solid #FECACA", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: "#991B1B" }}>
          ❌ Gagal memuat data: {loadError}
        </div>
      )}

      {!activePeriod && !loading && (
        <div style={{ textAlign: "center", padding: "48px", background: "var(--surface)", borderRadius: 16, border: "1.5px solid var(--border)" }}>
          <div style={{ fontSize: 40, marginBottom: 10 }}>💰</div>
          <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>Belum ada data</p>
          <p style={{ fontSize: 12, color: "var(--text3)", marginTop: 4 }}>Klik &quot;Sync Hari Ini&quot; buat narik data pertama kali</p>
        </div>
      )}

      {activePeriod && (
        <>
          {/* KPI row — DIBALIKIN ke 6 kartu angka polos (diminta user:
              versi gauge/mini-bar sebelumnya nggak kebaca maksudnya).
              Paragraf penjelasan panjang (V06 histori, EDI vs Ficom Lite)
              TETAP di modal info (ⓘ di judul) — itu bagian yang memang
              dikeluhin kepanjangan, bukan kartu-kartunya. */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(6,1fr)", gap: 8 }}>
            {[
              { label: "Total Omset (EDI)", value: fmtPeso(totalOmsetActive), color: "#16A34A", icon: "💰" },
              { label: "Total Target (EDI)", value: fmtPeso(totalTargetActive), color: "#1E3A5F", icon: "🎯" },
              { label: "% Achievement", value: fmtPct(pctAchievement), color: pctAchievement >= 100 ? "#16A34A" : "#DC2626", icon: pctAchievement >= 100 ? "✅" : "⚠️" },
              {
                label: "Ficom Lite — Omset",
                value: ficomRef ? fmtPeso(ficomRef.value) : "n/a — belum sync",
                color: "#0369A1", icon: "📱",
              },
              {
                label: "Ficom Lite — Target",
                value: ficomRef ? fmtPeso(ficomRef.target) : "n/a — belum sync",
                color: "#0369A1", icon: "📱",
              },
              {
                label: "Selisih Omset (EDI − Ficom Lite)",
                value: ficomRef ? fmtPeso(selisihOmsetFicomLite || 0) : "n/a",
                color: selisihOmsetFicomLite != null && Math.abs(selisihOmsetFicomLite) < 1 ? "#16A34A" : "#DC2626",
                icon: "⚖️",
              },
            ].map((c, i) => (
              <div key={i} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
                <div style={{ height: 2, background: c.color }} />
                <div style={{ padding: "10px 12px" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                    <span style={{ fontSize: 9, color: "var(--text3)", fontWeight: 600, lineHeight: 1.3 }}>{c.label}</span>
                    <span style={{ fontSize: 14 }}>{c.icon}</span>
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: c.color, letterSpacing: "-0.02em" }}>{c.value}</div>
                </div>
              </div>
            ))}
          </div>

          <p style={{ fontSize: 10, color: "var(--text3)" }}>
            {activeRows.length} ADP · periode {monthLabel(activePeriod)} · sync {activeRows[0] ? new Date(activeRows[0].synced_at).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-"}
          </p>

          {/* Pareto chart nasional — DISEDERHANAKAN: sebelumnya ada garis merah
              "kumulatif %" di sumbu kanan, tapi user tetap bingung ngiranya
              itu "rata-rata" (padahal kumulatif, konsep beda) walau sudah
              dikasih caption penjelasan. Daripada terus dijelasin ulang,
              garisnya dibuang — insight Pareto-nya (berapa ADP nyumbang 80%
              omset) langsung ditulis sebagai kalimat di bawah, jauh lebih
              gampang dipahami daripada baca kurva. Nama ADP di sumbu-X tetap
              disembunyikan (85 ADP ditulis semua numpuk nggak kebaca),
              diganti arahkan kursor ke bar buat lihat nama & angkanya. */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px" }}>
            <h3 style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", marginBottom: 2 }}>Omset per ADP — Nasional ({monthLabel(activePeriod)})</h3>
            <p style={{ fontSize: 10, color: "var(--text3)", marginBottom: 4 }}>
              {paretoData.length} ADP, diurut dari omset tertinggi ke terkecil — arahkan kursor ke bar buat lihat nama & angkanya
            </p>
            <p style={{ fontSize: 12, color: "var(--text)", marginBottom: 10, background: "var(--surface2)", borderRadius: 6, padding: "6px 10px", display: "inline-block" }}>
              📌 <strong>{pareto80Count} dari {paretoData.length} ADP teratas</strong> ({fmtPct((pareto80Count / Math.max(paretoData.length, 1)) * 100)} dari semua ADP) udah nyumbang <strong>80%</strong> dari total omset nasional ({fmtPeso(totalOmsetActive)}) — sisanya ({paretoData.length - pareto80Count} ADP) cuma nyumbang 20%.
            </p>
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart data={paretoData} margin={{ top: 4, right: 8, left: -8, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="name" tick={false} tickLine={false} axisLine={{ stroke: "var(--border)" }} height={10} />
                <YAxis tick={{ fontSize: 9 }} tickFormatter={fmtCompact} />
                <Tooltip formatter={(value: number) => [fmtPeso(value), "Omset"]} />
                <Bar dataKey="omset" name="Omset" fill="#16A34A" radius={[2, 2, 0, 0]} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Top 10 Nasional */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px" }}>
            <h3 style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", marginBottom: 10 }}>Semua ADP — Penyumbang Omset Nasional ({monthLabel(activePeriod)}) · {paretoData.length} ADP</h3>
            <div style={{ maxHeight: 420, overflowY: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                <thead>
                  <tr style={{ textAlign: "left", color: "var(--text3)", borderBottom: "1px solid var(--border)", background: "var(--surface)", position: "sticky", top: 0 }}>
                    <th style={{ padding: "6px 8px" }}>#</th>
                    <th style={{ padding: "6px 8px" }}>ADP</th>
                    <th style={{ padding: "6px 8px" }}>RDM</th>
                    <th style={{ padding: "6px 8px" }}>ADM</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Omset</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>% Total</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Target</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>%</th>
                  </tr>
                </thead>
                <tbody>
                  {paretoData.map((r, i) => {
                    const full = activeRows.find(x => (x.distributor_nm || x.distributor_id) === r.name)
                    return (
                      <tr key={i} style={{ borderBottom: "1px solid var(--border)" }}>
                        <td style={{ padding: "6px 8px", color: "var(--text3)" }}>{i + 1}</td>
                        <td style={{ padding: "6px 8px", fontWeight: 600, color: "var(--text)" }}>{r.name}</td>
                        <td style={{ padding: "6px 8px", color: "var(--text3)" }}>{full?.grsm_name || "-"}</td>
                        <td style={{ padding: "6px 8px", color: "var(--text3)" }}>{full?.rsm_name || "-"}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700, color: "#16A34A" }}>{fmtPeso(r.omset)}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text3)" }}>{totalOmsetActive > 0 ? fmtPct((r.omset / totalOmsetActive) * 100) : "-"}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text3)" }}>{fmtPeso(full?.target_omset || 0)}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", color: (full?.perc_omset || 0) >= 100 ? "#16A34A" : "#DC2626" }}>{full?.perc_omset != null ? fmtPct(full.perc_omset) : "-"}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Breakdown per Wilayah — SEMUA ADP (bukan cuma top 3 lagi), tiap
              kartu wilayah scroll sendiri (max-height) biar halaman nggak
              kepanjangan tapi datanya tetap lengkap bisa di-scroll. */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px" }}>
            <h3 style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", marginBottom: 2 }}>Breakdown Omset per Wilayah ({monthLabel(activePeriod)})</h3>
            <p style={{ fontSize: 10, color: "var(--text3)", marginBottom: 10 }}>
              Semua ADP per wilayah, diurut dari omset tertinggi (scroll di tiap kotak buat lihat semua) · <strong>&quot;Lainnya&quot;</strong> = ADP yang distributor_id-nya belum ke-mapping ke wilayah manapun di Master Data ADP (region_name-nya kosong/nggak ketemu di tabel master_data_adp) — bukan wilayah asli
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(260px,1fr))", gap: 10 }}>
              {wilayahBreakdown.map((w) => (
                <div key={w.wilayah} style={{ border: "1px solid var(--border)", borderRadius: 10, background: "var(--surface2)", overflow: "hidden" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", borderBottom: "1px solid var(--border)" }}>
                    <span style={{ fontSize: 11, fontWeight: 800, color: "var(--text)" }}>{w.wilayah}</span>
                    <span style={{ fontSize: 9, color: "var(--text3)" }}>{w.all.length} ADP · {fmtPeso(w.total)}</span>
                  </div>
                  <div style={{ maxHeight: 220, overflowY: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 10 }}>
                      <tbody>
                        {w.all.map((r, i) => (
                          <tr key={r.id} style={{ borderBottom: "1px solid var(--border)" }}>
                            <td style={{ padding: "4px 8px", color: "var(--text3)", width: 18 }}>{i + 1}</td>
                            <td style={{ padding: "4px 8px", color: "var(--text2)" }}>{r.distributor_nm || r.distributor_id}</td>
                            <td style={{ padding: "4px 8px", textAlign: "right", fontWeight: 700, color: "#16A34A", whiteSpace: "nowrap" }}>{fmtPeso(r.nilai_omset || 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Ringkasan Bulanan — semua bulan Jan s/d sekarang dalam 1 layar,
              klik barisnya buat langsung pindah dropdown di banner ke bulan itu. */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px" }}>
            <h3 style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", marginBottom: 10 }}>Ringkasan Bulanan — Jan s/d {monthLabel(activePeriod)}</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--text3)", borderBottom: "1px solid var(--border)" }}>
                  <th style={{ padding: "6px 8px" }}>Bulan</th>
                  <th style={{ padding: "6px 8px" }}>ADP</th>
                  <th style={{ padding: "6px 8px", textAlign: "right" }}>Total Omset</th>
                  <th style={{ padding: "6px 8px", textAlign: "right" }}>Total Target</th>
                  <th style={{ padding: "6px 8px", textAlign: "right" }}>%</th>
                </tr>
              </thead>
              <tbody>
                {trendData.map(t => (
                  <tr key={t.periodMonth} onClick={() => setSelectedPeriod(t.periodMonth)}
                    style={{ borderBottom: "1px solid var(--border)", cursor: "pointer", background: t.periodMonth === activePeriod ? "var(--surface2)" : "transparent" }}>
                    <td style={{ padding: "6px 8px", fontWeight: t.periodMonth === activePeriod ? 800 : 600, color: "var(--text)" }}>{t.label}</td>
                    <td style={{ padding: "6px 8px", color: "var(--text3)" }}>{t.adpCount}</td>
                    <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700, color: "#16A34A" }}>{fmtPeso(t.omset)}</td>
                    <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text3)" }}>{fmtPeso(t.target)}</td>
                    <td style={{ padding: "6px 8px", textAlign: "right", color: t.pct >= 100 ? "#16A34A" : "#DC2626" }}>{fmtPct(t.pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Trend bulanan */}
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px" }}>
            <h3 style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", marginBottom: 10 }}>Trend Bulanan — Omset vs Target (Jan s/d {monthLabel(activePeriod)})</h3>
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={trendData} margin={{ top: 4, right: 8, left: -8, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 9 }} tickFormatter={fmtCompact} />
                <Tooltip formatter={(value: number) => fmtPeso(value)} />
                <Legend wrapperStyle={{ fontSize: 10 }} />
                <Area type="monotone" dataKey="omset" name="Omset" stroke="#16A34A" fill="#16A34A" fillOpacity={0.15} strokeWidth={2} />
                <Area type="monotone" dataKey="target" name="Target" stroke="#1E3A5F" fill="#1E3A5F" fillOpacity={0.08} strokeWidth={2} strokeDasharray="4 4" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
      )}

      {/* ── Ringkasan Tahunan — LIVE dari omzet_phi_snapshot, diredesign
          total (diminta user): kartu disederhanakan (perbandingan ke
          tahun lalu dipindah ke tabel/wilayah, bukan headline yang
          membingungkan), SEMUA ADP ditampilin sebagai tabel (bukan cuma
          10 di bar chart), chart Growth per-ADP DIHAPUS (terlalu noisy),
          diganti breakdown per WILAYAH (pie + YoY per wilayah, lebih
          stabil), + kartu Coverage (CB/OA) yang sebelumnya kehitung tapi
          nggak pernah ditampilin. ── */}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ fontSize: 13, fontWeight: 800, color: "var(--text)", display: "flex", alignItems: "center", gap: 6 }}>
            📅 Ringkasan Tahunan
            {yearlyYears.length > 0 && (
              <select value={activeYearlyYear || ""} onChange={e => setSelectedYearlyYear(Number(e.target.value))}
                style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface2)", fontSize: 11, fontWeight: 700, color: "var(--text)", fontFamily: "inherit" }}>
                {yearlyYears.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            )}
          </h3>
          {activeYearlyYear && (
            <button onClick={handleYearlyExport} style={{ padding: "5px 10px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--surface2)", cursor: "pointer", fontSize: 11, fontWeight: 600, color: "var(--text2)", fontFamily: "inherit" }}>
              📊 Export CSV
            </button>
          )}
        </div>

        {activeYearlyYear ? (
          <>
            {/* 4 kartu, 1 angka/tujuan per kartu — nggak ada lagi kartu
                yang nyampur beberapa konsep sekaligus (dulu "Omset →" +
                "YoY" + ikon warning digabung 1 kartu, bikin bingung). */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8 }}>
              <div style={{ background: "var(--surface2)", borderRadius: 10, padding: "10px 12px" }}>
                <div style={{ fontSize: 9, color: "var(--text3)", fontWeight: 600, marginBottom: 4 }}>Total Omset {activeYearlyYear}</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text)" }}>{fmtPeso(yearlySttCurrentTotal)}</div>
                <div style={{ fontSize: 10, color: "var(--text3)" }}>{activeYearlyRows.length} ADP tercatat</div>
              </div>
              <div style={{ background: "var(--surface2)", borderRadius: 10, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10 }}>
                <Gauge pct={yearlyAchNasional} color={yearlyAchNasional >= 100 ? "#16A34A" : "#DC2626"} size={44} />
                <div>
                  <div style={{ fontSize: 9, color: "var(--text3)", fontWeight: 600 }}>Achievement</div>
                  <div style={{ fontSize: 10, color: "var(--text3)" }}>Target {fmtPeso(yearlyTargetTotal)}</div>
                </div>
              </div>
              <div style={{ background: "var(--surface2)", borderRadius: 10, padding: "10px 12px" }}>
                <div style={{ fontSize: 9, color: "var(--text3)", fontWeight: 600, marginBottom: 4 }}>ADP Capai Target</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text)" }}>{yearlyAchMetCount} <span style={{ fontSize: 11, color: "var(--text3)", fontWeight: 600 }}>/ {yearlyAchComputed.length}</span></div>
                <div style={{ fontSize: 10, color: "var(--text3)" }}>sudah capai target 100%</div>
              </div>
              <div style={{ background: "var(--surface2)", borderRadius: 10, padding: "10px 12px" }}>
                <div style={{ fontSize: 9, color: "var(--text3)", fontWeight: 600, marginBottom: 4 }}>Coverage (CB / OA)</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text)" }}>{yearlyCbTotal.toLocaleString("id-ID")} / {yearlyMtdOaTotal.toLocaleString("id-ID")}</div>
                <div style={{ fontSize: 10, color: "var(--text3)" }}>{yearlyOaVsCb != null ? `${fmtPct(yearlyOaVsCb)} outlet aktif dari cakupan` : "belum ada data"}</div>
              </div>
            </div>

            {/* Semua ADP (bukan cuma top 10) — tabel scroll, nama kebaca
                langsung tanpa hover (diminta user). */}
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>Semua ADP — Omset {activeYearlyYear} ({yearlyAllAdp.length} ADP)</div>
              <div style={{ maxHeight: 360, overflowY: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                  <thead>
                    <tr style={{ textAlign: "left", color: "var(--text3)", borderBottom: "1px solid var(--border)", background: "var(--surface)", position: "sticky", top: 0 }}>
                      <th style={{ padding: "6px 8px" }}>#</th>
                      <th style={{ padding: "6px 8px" }}>ADP</th>
                      <th style={{ padding: "6px 8px", textAlign: "right" }}>Omset {activeYearlyYear}</th>
                      <th style={{ padding: "6px 8px", textAlign: "right" }}>Omset {activeYearlyYear - 1}</th>
                      <th style={{ padding: "6px 8px", textAlign: "right" }}>% Total</th>
                      <th style={{ padding: "6px 8px", textAlign: "right" }}>Achievement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearlyAllAdp.map((r, i) => (
                      <tr key={r.distributorId} style={{ borderBottom: "1px solid var(--border)" }}>
                        <td style={{ padding: "6px 8px", color: "var(--text3)" }}>{i + 1}</td>
                        <td style={{ padding: "6px 8px", fontWeight: 600, color: "var(--text)" }}>{r.adpName}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700, color: "#16A34A" }}>{fmtPeso(r.sttCurrent)}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text3)" }}>{r.sttPrev > 0 ? fmtPeso(r.sttPrev) : "–"}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text3)" }}>{yearlySttCurrentTotal > 0 ? fmtPct((r.sttCurrent / yearlySttCurrentTotal) * 100) : "-"}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", color: r.achievement != null ? (r.achievement >= 100 ? "#16A34A" : "#DC2626") : "var(--text3)" }}>{r.achievement != null ? fmtPct(r.achievement) : "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Breakdown per Wilayah — pie (komposisi tahun ini) + daftar
                YoY per wilayah (jauh lebih stabil drpd per-ADP: puluhan
                ADP digabung per wilayah, 1-2 ADP yang datanya pincang
                nggak langsung bikin angka ekstrem). */}
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>Breakdown per Wilayah — Omset {activeYearlyYear - 1} vs {activeYearlyYear}</div>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                <div style={{ width: 170, flexShrink: 0 }}>
                  <ResponsiveContainer width="100%" height={170}>
                    <PieChart>
                      <Pie data={yearlyWilayahPieData} dataKey="value" nameKey="name" innerRadius={40} outerRadius={75} paddingAngle={2}>
                        {yearlyWilayahPieData.map((d, i) => <Cell key={i} fill={d.color} />)}
                      </Pie>
                      <Tooltip formatter={(v: number, n: string) => [fmtPeso(v), n]} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div style={{ fontSize: 9, color: "var(--text3)", textAlign: "center" }}>komposisi omset {activeYearlyYear}</div>
                </div>
                <div style={{ flex: "1 1 280px", display: "flex", flexDirection: "column", gap: 6 }}>
                  {yearlyWilayahBreakdown.map((w, i) => (
                    <div key={w.wilayah} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", background: "var(--surface2)", borderRadius: 8 }}>
                      <span style={{ width: 9, height: 9, borderRadius: "50%", background: YEARLY_WILAYAH_COLORS[i % YEARLY_WILAYAH_COLORS.length], flexShrink: 0 }} />
                      <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", width: 70, flexShrink: 0 }}>{w.wilayah}</span>
                      <span style={{ fontSize: 11, color: "var(--text3)", flex: 1 }}>{w.prev > 0 ? fmtPeso(w.prev) : "–"} → <strong style={{ color: "var(--text)" }}>{fmtPeso(w.current)}</strong></span>
                      {w.growth != null ? (
                        <span style={{ fontSize: 10.5, fontWeight: 700, color: w.growth >= 0 ? "#16A34A" : "#DC2626", display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                          {w.growth >= 0 ? "▲" : "▼"} {fmtPct(Math.abs(w.growth))}
                          {Math.abs(w.growth) > 300 && <span title={`Data ${activeYearlyYear - 1} wilayah ini kemungkinan belum lengkap`} style={{ cursor: "help" }}>⚠️</span>}
                        </span>
                      ) : (
                        <span style={{ fontSize: 10, color: "var(--text3)", flexShrink: 0 }}>belum ada data {activeYearlyYear - 1}</span>
                      )}
                      {w.achievement != null && (
                        <span style={{ fontSize: 9, fontWeight: 700, padding: "2px 7px", borderRadius: 999, background: w.achievement >= 100 ? "#DCFCE7" : "#FEE2E2", color: w.achievement >= 100 ? "#166534" : "#991B1B", flexShrink: 0 }}>{fmtPct(w.achievement)}</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div style={{ textAlign: "center", padding: "24px", color: "var(--text3)", fontSize: 12 }}>
            Belum ada data tahunan — jalankan &quot;Sync Hari Ini&quot;/&quot;Tarik Histori dari Ficom&quot; di atas dulu buat isi data bulanannya.
          </div>
        )}
      </div>

      {/* ── Peta 3D Filipina per zona — diminta user, ditaruh paling
          bawah, layout kanan-kiri (peta kiri, panel info kanan — SELALU
          ada isi, bukan cuma pas diklik) + background putih/tema (bukan
          gelap kayak sebelumnya). Cuma render kalau ada data tahunan. ── */}
      {activeYearlyYear && Object.keys(yearlyZoneStats).length > 0 && (
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
          <div>
            <h3 style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>🗺️ Peta Omset per Wilayah — {activeYearlyYear}</h3>
            <p style={{ fontSize: 10, color: "var(--text3)" }}>Tinggi zona ngikutin besar omset-nya — arahkan kursor buat lihat angka, klik buat lihat detail.</p>
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <div style={{ flex: "2 1 420px", minWidth: 280 }}>
              <PhilippinesMap3D zoneStats={yearlyZoneStats} selectedZone={selectedMapZone} onSelectZone={setSelectedMapZone} />
            </div>

            <div style={{ flex: "1 1 260px", minWidth: 240, background: "var(--surface2)", borderRadius: 10, padding: "12px 14px" }}>
              {!selectedMapZone ? (
                <>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>Semua Wilayah</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {ZONES_FOR_MAP.filter(z => yearlyZoneStats[z]).map(z => (
                      <button key={z} onClick={() => setSelectedMapZone(z)}
                        style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 8px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", cursor: "pointer", textAlign: "left", fontFamily: "inherit" }}>
                        <span style={{ width: 9, height: 9, borderRadius: "50%", background: ZONE_COLORS[z], flexShrink: 0 }} />
                        <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", flex: 1 }}>{ZONE_LABELS[z]}</span>
                        <span style={{ fontSize: 10, color: "var(--text3)" }}>{fmtPeso(yearlyZoneStats[z].current)}</span>
                      </button>
                    ))}
                  </div>
                  <p style={{ fontSize: 10, color: "var(--text3)", marginTop: 10 }}>Klik salah satu wilayah (di sini atau di peta) buat lihat detail ADP-nya.</p>
                </>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <button onClick={() => setSelectedMapZone(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--accent)", fontSize: 11, fontWeight: 700, padding: 0, fontFamily: "inherit" }}>← Semua Wilayah</button>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                    <span style={{ width: 10, height: 10, borderRadius: "50%", background: ZONE_COLORS[selectedMapZone] }} />
                    <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>{ZONE_LABELS[selectedMapZone]}</div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, color: "var(--text2)", marginBottom: 10 }}>
                    <span>Omset: <strong style={{ color: "var(--text)" }}>{fmtPeso(yearlyZoneStats[selectedMapZone].current)}</strong>{yearlyZoneStats[selectedMapZone].prev > 0 && <> (dari {fmtPeso(yearlyZoneStats[selectedMapZone].prev)})</>}</span>
                    {yearlyZoneStats[selectedMapZone].achievement != null && <span>Achievement: <strong style={{ color: yearlyZoneStats[selectedMapZone].achievement! >= 100 ? "#16A34A" : "#DC2626" }}>{fmtPct(yearlyZoneStats[selectedMapZone].achievement!)}</strong></span>}
                    {yearlyZoneStats[selectedMapZone].growth != null && <span>Growth: <strong style={{ color: yearlyZoneStats[selectedMapZone].growth! >= 0 ? "#16A34A" : "#DC2626" }}>{yearlyZoneStats[selectedMapZone].growth! >= 0 ? "▲" : "▼"} {fmtPct(Math.abs(yearlyZoneStats[selectedMapZone].growth!))}</strong></span>}
                    <span>{selectedZoneAdp.length} ADP</span>
                  </div>
                  <div style={{ maxHeight: 220, overflowY: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                      <tbody>
                        {selectedZoneAdp.map((r, i) => (
                          <tr key={r.distributorId} style={{ borderBottom: "1px solid var(--border)" }}>
                            <td style={{ padding: "4px 6px", color: "var(--text3)", width: 18 }}>{i + 1}</td>
                            <td style={{ padding: "4px 6px", color: "var(--text2)" }}>{r.adpName}</td>
                            <td style={{ padding: "4px 6px", textAlign: "right", fontWeight: 700, color: "#16A34A", whiteSpace: "nowrap" }}>{fmtPeso(r.sttCurrent)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {sourceInfoOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 16 }}
          onClick={() => setSourceInfoOpen(false)}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: "var(--surface)", borderRadius: 14, padding: "20px 22px", maxWidth: 480, width: "100%", maxHeight: "80vh", overflowY: "auto" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <h3 style={{ fontSize: 14, fontWeight: 800, color: "var(--text)" }}>Sumber Data Omzet PHI</h3>
              <button onClick={() => setSourceInfoOpen(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text3)", fontSize: 20, lineHeight: 1, padding: "0 4px" }}>×</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12, color: "var(--text2)", lineHeight: 1.6 }}>
              <div>
                <strong style={{ color: "var(--text)" }}>💰 Omset &amp; Target</strong> — ditarik otomatis dari <strong>Ficom</strong> (ficom-phi.mayora.co.id), laporan <code>EDI200001 &quot;EDI OMSET DASHBOARD&quot;</code>. Field <code>nilai_omset</code>/<code>target_omset</code> per ADP (distributor), per bulan.
              </div>
              <div>
                <strong style={{ color: "var(--text)" }}>📱 Ficom Lite — Omset/Target</strong> — pembanding dari aplikasi <strong>Ficom Lite</strong> (dipakai salesman di lapangan), komponen &quot;Monthly STT&quot; (C12). Sumber ini TERPISAH dari EDI, bukan hasil hitung yang sama — wajar ada selisih kecil (di bawah ~5-10% masih dianggap &quot;cocok&quot;, kalau melebar jauh baru perlu dicurigai ada masalah data).
              </div>
              <div>
                <strong style={{ color: "var(--text)" }}>🔄 Cara data ter-update</strong> — belum ada jadwal otomatis (cron), harus di-trigger manual lewat tombol &quot;Sync Hari Ini&quot; (bulan berjalan) atau &quot;Tarik Histori dari Ficom&quot; (Januari tahun lalu s/d bulan ini, ~2 tahun — dibutuhin buat perbandingan YoY di Ringkasan Tahunan).
              </div>
              <div>
                <strong style={{ color: "var(--text)" }}>⚠️ Soal data bulan lampau</strong> — hasil &quot;Tarik Histori&quot; didapat dari trik set tanggal cutoff ke akhir bulan itu, belum tervalidasi apakah Ficom beneran menghitung ulang berdasarkan tanggal tsb. Kalau tren bulanan di chart bawah terlihat flat/sama persis tiap bulan, cek manual dulu.
              </div>
              <div style={{ background: "var(--surface2)", borderRadius: 8, padding: "8px 10px", fontSize: 11, color: "var(--text3)" }}>
                Data yang lagi ditampilkan: <strong>{activeRows.length} ADP</strong> untuk periode <strong>{activePeriod ? monthLabel(activePeriod) : "-"}</strong>, terakhir sync {activeRows[0] ? new Date(activeRows[0].synced_at).toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-"}.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
