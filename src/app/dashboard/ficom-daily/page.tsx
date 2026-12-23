"use client"
// PATH: src/app/dashboard/ficom-daily/page.tsx
//
// KPI Harian Ficom: snapshot harian KPI tab Main dashboard Ficom
// (tabel ficom_kpi_daily, diisi /api/ficom-daily-sync) yang dibandingkan
// dengan hari-hari sebelumnya. Pengganti screenshot manual tiap hari.

import { useCallback, useEffect, useMemo, useState } from "react"
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts"
import { supabase } from "@/lib/supabase"

type KpiRow = {
  snapshot_date: string; emp_id: string; emp_name: string | null
  keterangan: string; target: number | null; nilai: number | null; persen: number | null
  synced_at: string
}

// Kode keterangan dari API → label yang tampil di tab Main Ficom (urutan
// sama dengan urutan baris di Ficom). Kode yang belum dikenal tetap tampil
// pakai kodenya sendiri.
const METRICS: { code: string; label: string; lowerIsBetter?: boolean }[] = [
  { code: "OMSET",     label: "STT" },
  { code: "CBCOVER",   label: "MCP" },
  { code: "OA",        label: "AO" },
  { code: "ECSTDCALL", label: "PRODCALL (Call)" },
  { code: "ECSTDMTD",  label: "PRODCALL (MTD)" },
  { code: "SBPT",      label: "AVG SUBBR." },
  { code: "IPT",       label: "AVG LINESC" },
  { code: "BRC_MAP",   label: "QR MAP" },
  { code: "BRC_UNMAP", label: "QR UNMAP", lowerIsBetter: true },
  { code: "HHT",       label: "SCAN GLOB" },
  { code: "HHT_KPL",   label: "SCAN RCP" },
  { code: "HKA",       label: "HKA" },
  { code: "HKE",       label: "HKE" },
]
const labelOf = (code: string) => METRICS.find(m => m.code === code)?.label || code
const lowerIsBetter = (code: string) => !!METRICS.find(m => m.code === code)?.lowerIsBetter

const ACCENT = "#3949AB" // biru header Ficom
const RANGES = [14, 30, 60, 90]
const MATRIX_COLS = 7

const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 })
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : nf.format(n))
const fmtSigned = (n: number) => (n > 0 ? "+" : "") + nf.format(n)
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("id-ID", { weekday: "short", day: "2-digit", month: "short", year: "numeric" })
const fmtDateShort = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("id-ID", { day: "2-digit", month: "short" })
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000)
const manilaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())

// Baris + selisih terhadap snapshot SEBELUMNYA yang tersedia (bukan selalu
// persis kemarin: kalau ada hari yang bolong, dibandingkan ke hari terakhir
// yang ada, dan jaraknya ditampilkan). Nilai Ficom kumulatif per bulan
// (MTD), jadi lintas bulan selisihnya tidak dihitung (angka reset).
type DiffRow = KpiRow & { prevDate: string | null; gap: number | null; dNilai: number | null; dPersen: number | null; newMonth: boolean }
function withDiff(asc: KpiRow[]): DiffRow[] {
  return asc.map((r, i) => {
    const p = i > 0 ? asc[i - 1] : null
    const newMonth = !!p && p.snapshot_date.slice(0, 7) !== r.snapshot_date.slice(0, 7)
    const comparable = !!p && !newMonth
    return {
      ...r,
      prevDate: p?.snapshot_date ?? null,
      gap: p ? daysBetween(p.snapshot_date, r.snapshot_date) : null,
      dNilai: comparable && r.nilai !== null && p!.nilai !== null ? r.nilai - p!.nilai : null,
      dPersen: comparable && r.persen !== null && p!.persen !== null ? +(r.persen - p!.persen).toFixed(2) : null,
      newMonth,
    }
  })
}

function DeltaBadge({ value, code, suffix = "" }: { value: number | null; code: string; suffix?: string }) {
  if (value === null) return <span style={{ color: "var(--text3)" }}>—</span>
  if (value === 0) return <span style={{ color: "var(--text3)", fontWeight: 600 }}>0{suffix}</span>
  const good = lowerIsBetter(code) ? value < 0 : value > 0
  return (
    <span style={{ color: good ? "#16A34A" : "#DC2626", fontWeight: 700 }}>
      {value > 0 ? "▲" : "▼"} {fmtSigned(value)}{suffix}
    </span>
  )
}

export default function FicomDailyPage() {
  const [rows, setRows] = useState<KpiRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [range, setRange] = useState(30)
  const [metric, setMetric] = useState("OMSET")
  const [tab, setTab] = useState<"metric" | "all">("metric")
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState("")
  const [bfDate, setBfDate] = useState(manilaToday())
  const [bfDays, setBfDays] = useState(7)

  const loadData = useCallback(async () => {
    setLoading(true); setLoadError("")
    // +1 hari ekstra biar baris paling tua di range tetap punya pembanding.
    const from = new Date(Date.now() - (range + 1) * 86400000).toISOString().slice(0, 10)
    const { data, error } = await supabase
      .from("ficom_kpi_daily")
      .select("snapshot_date,emp_id,emp_name,keterangan,target,nilai,persen,synced_at")
      .gte("snapshot_date", from)
      .order("snapshot_date", { ascending: true })
      .limit(5000)
    if (error) setLoadError(error.message)
    setRows((data || []) as KpiRow[])
    setLoading(false)
  }, [range])

  useEffect(() => { loadData() }, [loadData])

  async function runSync(body: { date?: string; days?: number }) {
    setSyncing(true); setSyncMsg("")
    try {
      const res = await fetch("/api/ficom-daily-sync", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok && !data.results) throw new Error(data.error || `Sync gagal (HTTP ${res.status})`)
      const failed = (data.results || []).filter((r: { error?: string }) => r.error)
      const failTxt = failed.length ? ` · ${failed.length} gagal: ${failed.slice(0, 3).map((f: { date: string; error: string }) => `${f.date} (${f.error})`).join(", ")}${failed.length > 3 ? ", …" : ""}` : ""
      setSyncMsg(`${data.ok > 0 ? "✅" : "❌"} ${data.ok} hari tersimpan (akun ${data.superiorId})${failTxt}`)
      await loadData()
    } catch (e) {
      setSyncMsg("❌ " + (e instanceof Error ? e.message : String(e)))
    }
    setSyncing(false)
  }

  // Kalau suatu saat ada lebih dari 1 emp_id, pakai yang paling baru disync.
  const empId = rows.length ? rows[rows.length - 1].emp_id : null
  const empName = rows.length ? rows[rows.length - 1].emp_name : null
  const mine = useMemo(() => rows.filter(r => r.emp_id === empId), [rows, empId])

  const byMetric = useMemo(() => {
    const m = new Map<string, DiffRow[]>()
    const grouped = new Map<string, KpiRow[]>()
    for (const r of mine) {
      if (!grouped.has(r.keterangan)) grouped.set(r.keterangan, [])
      grouped.get(r.keterangan)!.push(r)
    }
    for (const [k, list] of grouped) m.set(k, withDiff(list))
    return m
  }, [mine])

  const metricCodes = useMemo(() => {
    const known = METRICS.map(m => m.code).filter(c => byMetric.has(c))
    const unknown = [...byMetric.keys()].filter(c => !METRICS.some(m => m.code === c)).sort()
    return [...known, ...unknown]
  }, [byMetric])

  const rangeStart = new Date(Date.now() - range * 86400000).toISOString().slice(0, 10)
  const series = (byMetric.get(metric) || []).filter(r => r.snapshot_date >= rangeStart)
  const latest = series[series.length - 1]
  const tableRows = [...series].reverse()

  const allDates = useMemo(() => [...new Set(mine.map(r => r.snapshot_date))].sort(), [mine])
  const matrixDates = allDates.slice(-MATRIX_COLS).reverse()
  const lastSynced = mine.length ? mine.reduce((a, r) => (r.synced_at > a ? r.synced_at : a), "") : ""

  const card = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12 } as const
  const th = { padding: "8px 10px", fontSize: 10, fontWeight: 700, color: "var(--text3)", textTransform: "uppercase" as const, letterSpacing: "0.04em", textAlign: "right" as const, whiteSpace: "nowrap" as const, borderBottom: "1px solid var(--border)", background: "var(--surface2)", position: "sticky" as const, top: 0 }
  const td = { padding: "8px 10px", fontSize: 12, textAlign: "right" as const, whiteSpace: "nowrap" as const, borderBottom: "1px solid var(--border)", fontVariantNumeric: "tabular-nums" as const }

  return (
    <div style={{ padding: "20px 24px", fontFamily: "'Plus Jakarta Sans',sans-serif", background: "var(--bg)", minHeight: "100%", display: "flex", flexDirection: "column", gap: 14 }}>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

      {/* Banner */}
      <div style={{ background: `linear-gradient(135deg,#1A237E,${ACCENT})`, borderRadius: 14, padding: "18px 22px", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 42, height: 42, borderRadius: 12, background: "rgba(255,255,255,0.14)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>📊</div>
          <div>
            <h1 style={{ fontSize: 17, fontWeight: 800, color: "white", margin: 0 }}>KPI Harian Ficom</h1>
            <p style={{ fontSize: 11, color: "rgba(255,255,255,0.6)", margin: "3px 0 0" }}>
              {empId ? `${empId} · ${empName || ""}` : "Belum ada data"} · Sync terakhir: {lastSynced ? new Date(lastSynced).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"} · Auto-sync tiap malam (23:30 Manila)
            </p>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => runSync({})} disabled={syncing}
            style={{ padding: "7px 14px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.3)", background: "rgba(255,255,255,0.18)", color: "white", fontSize: 11, fontWeight: 700, cursor: syncing ? "not-allowed" : "pointer", fontFamily: "inherit" }}>
            <span style={{ display: "inline-block", animation: syncing ? "spin 0.8s linear infinite" : "none" }}>⚡</span> {syncing ? "Sync..." : "Sync hari ini"}
          </button>
          <button onClick={loadData} disabled={loading}
            style={{ padding: "7px 14px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.2)", background: "rgba(255,255,255,0.08)", color: "white", fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Tarik mundur */}
      <div style={{ ...card, padding: "12px 16px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12 }}>
        <span style={{ fontWeight: 700 }}>⏪ Tarik data tanggal lalu</span>
        <span style={{ color: "var(--text3)" }}>sampai tanggal</span>
        <input type="date" value={bfDate} max={manilaToday()} onChange={e => setBfDate(e.target.value)}
          style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text)", fontFamily: "inherit", fontSize: 12 }} />
        <span style={{ color: "var(--text3)" }}>mundur</span>
        <input type="number" min={1} max={62} value={bfDays} onChange={e => setBfDays(Math.min(62, Math.max(1, Number(e.target.value) || 1)))}
          style={{ width: 60, padding: "5px 8px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text)", fontFamily: "inherit", fontSize: 12 }} />
        <span style={{ color: "var(--text3)" }}>hari</span>
        <button onClick={() => runSync({ date: bfDate, days: bfDays })} disabled={syncing}
          style={{ padding: "6px 12px", borderRadius: 6, border: "none", background: ACCENT, color: "white", fontWeight: 700, fontSize: 11, cursor: syncing ? "not-allowed" : "pointer", fontFamily: "inherit" }}>
          Tarik
        </button>
        <span style={{ color: "var(--text3)", fontSize: 11 }}>Data yang sudah ada untuk tanggal itu akan ditimpa.</span>
      </div>

      {syncMsg && (
        <div style={{ background: syncMsg.startsWith("✅") ? "#DCFCE7" : "#FEE2E2", border: `1px solid ${syncMsg.startsWith("✅") ? "#BBF7D0" : "#FECACA"}`, borderRadius: 8, padding: "10px 14px", fontSize: 12, color: syncMsg.startsWith("✅") ? "#166534" : "#991B1B" }}>{syncMsg}</div>
      )}
      {loadError && (
        <div style={{ background: "#FEE2E2", border: "1px solid #FECACA", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: "#991B1B" }}>
          ❌ Gagal memuat data: {loadError}{/relation|does not exist|schema cache/i.test(loadError) ? " (tabel ficom_kpi_daily belum dibuat, jalankan migration 20261223_ficom_kpi_daily.sql di Supabase)" : ""}
        </div>
      )}

      {!loading && !loadError && mine.length === 0 && (
        <div style={{ ...card, padding: 28, textAlign: "center", fontSize: 13, color: "var(--text3)" }}>
          Belum ada snapshot. Klik <b>Sync hari ini</b>, atau pakai <b>Tarik data tanggal lalu</b> untuk mengisi riwayat.
        </div>
      )}

      {mine.length > 0 && (
        <>
          {/* Tabs + range */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
              {([["metric", "📈 Per Metrik"], ["all", "🗂️ Semua Metrik"]] as const).map(([id, label]) => (
                <button key={id} onClick={() => setTab(id)}
                  style={{ padding: "9px 16px", border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 700, background: tab === id ? ACCENT : "transparent", color: tab === id ? "white" : "var(--text3)" }}>
                  {label}
                </button>
              ))}
            </div>
            {tab === "metric" && (
              <div style={{ display: "flex", gap: 4, fontSize: 11 }}>
                {RANGES.map(r => (
                  <button key={r} onClick={() => setRange(r)}
                    style={{ padding: "5px 10px", borderRadius: 99, border: `1px solid ${range === r ? ACCENT : "var(--border)"}`, background: range === r ? ACCENT : "var(--surface)", color: range === r ? "white" : "var(--text3)", cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}>
                    {r} hari
                  </button>
                ))}
              </div>
            )}
          </div>

          {tab === "metric" && (
            <>
              {/* Pilih metrik */}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {metricCodes.map(code => (
                  <button key={code} onClick={() => setMetric(code)} title={code}
                    style={{ padding: "6px 12px", borderRadius: 8, border: `1px solid ${metric === code ? ACCENT : "var(--border)"}`, background: metric === code ? "rgba(57,73,171,0.12)" : "var(--surface)", color: metric === code ? ACCENT : "var(--text)", fontSize: 11, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
                    {labelOf(code)}
                  </button>
                ))}
              </div>

              {/* KPI cards untuk snapshot terakhir */}
              {latest && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 8 }}>
                  {[
                    { label: `Target ${labelOf(metric)}`, value: fmt(latest.target) },
                    { label: `Actual ${labelOf(metric)}`, value: fmt(latest.nilai) },
                    { label: "Pencapaian", value: latest.persen === null ? "—" : `${fmt(latest.persen)}%` },
                  ].map(c => (
                    <div key={c.label} style={{ ...card, padding: "10px 14px" }}>
                      <div style={{ fontSize: 10, color: "var(--text3)", fontWeight: 600 }}>{c.label}</div>
                      <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: "-0.02em", color: ACCENT }}>{c.value}</div>
                      <div style={{ fontSize: 10, color: "var(--text3)" }}>{fmtDate(latest.snapshot_date)}</div>
                    </div>
                  ))}
                  <div style={{ ...card, padding: "10px 14px" }}>
                    <div style={{ fontSize: 10, color: "var(--text3)", fontWeight: 600 }}>Naik sejak snapshot sebelumnya</div>
                    <div style={{ fontSize: 18, fontWeight: 800, marginTop: 4 }}><DeltaBadge value={latest.dNilai} code={metric} /></div>
                    <div style={{ fontSize: 10, color: "var(--text3)" }}>
                      {latest.newMonth ? "Awal bulan (nilai Ficom reset)" : latest.prevDate ? `vs ${fmtDateShort(latest.prevDate)}` : "Belum ada pembanding"}
                    </div>
                  </div>
                </div>
              )}

              {/* Grafik */}
              <div style={{ ...card, padding: "14px 16px" }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>Tren {labelOf(metric)}: Actual vs Target</div>
                <div style={{ height: 240 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={series.map(r => ({ date: fmtDateShort(r.snapshot_date), Actual: r.nilai, Target: r.target }))} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="date" tick={{ fontSize: 10, fill: "var(--text3)" }} />
                      <YAxis tick={{ fontSize: 10, fill: "var(--text3)" }} tickFormatter={v => new Intl.NumberFormat("en-US", { notation: "compact" }).format(v)} width={50} />
                      <Tooltip formatter={(v: number) => fmt(v)} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line type="monotone" dataKey="Actual" stroke={ACCENT} strokeWidth={2} dot={{ r: 2 }} />
                      <Line type="monotone" dataKey="Target" stroke="#94A3B8" strokeWidth={1.5} strokeDasharray="5 4" dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Tabel per hari */}
              <div style={{ ...card, overflow: "auto", maxHeight: 520 }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={{ ...th, textAlign: "left" }}>Tanggal</th>
                      <th style={th}>Target</th>
                      <th style={th}>Actual</th>
                      <th style={th}>Δ Actual</th>
                      <th style={th}>%</th>
                      <th style={th}>Δ %</th>
                      <th style={th}>Kurang ke Target</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map(r => (
                      <tr key={r.snapshot_date}>
                        <td style={{ ...td, textAlign: "left", fontWeight: 600 }}>
                          {fmtDate(r.snapshot_date)}
                          {r.gap !== null && r.gap > 1 && !r.newMonth && <span style={{ marginLeft: 6, fontSize: 10, color: "#CA8A04", fontWeight: 500 }}>vs {r.gap} hari lalu</span>}
                          {r.newMonth && <span style={{ marginLeft: 6, fontSize: 10, color: "var(--text3)", fontWeight: 500 }}>awal bulan</span>}
                        </td>
                        <td style={td}>{fmt(r.target)}</td>
                        <td style={{ ...td, fontWeight: 700 }}>{fmt(r.nilai)}</td>
                        <td style={td}><DeltaBadge value={r.dNilai} code={metric} /></td>
                        <td style={td}>{r.persen === null ? "—" : `${fmt(r.persen)}%`}</td>
                        <td style={td}><DeltaBadge value={r.dPersen} code={metric} suffix=" pp" /></td>
                        <td style={{ ...td, color: "var(--text3)" }}>{r.target && r.nilai !== null ? fmt(Math.max(r.target - r.nilai, 0)) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === "all" && (
            <div style={{ ...card, overflow: "auto" }}>
              <div style={{ padding: "10px 14px", fontSize: 11, color: "var(--text3)" }}>
                Actual {MATRIX_COLS} snapshot terakhir. Angka kecil di bawah = selisih dari snapshot sebelumnya.
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={{ ...th, textAlign: "left" }}>Metrik</th>
                    <th style={th}>Target</th>
                    {matrixDates.map(d => <th key={d} style={th}>{fmtDateShort(d)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {metricCodes.map(code => {
                    const list = byMetric.get(code) || []
                    const byDate = new Map(list.map(r => [r.snapshot_date, r]))
                    const last = list[list.length - 1]
                    return (
                      <tr key={code} onClick={() => { setMetric(code); setTab("metric") }} style={{ cursor: "pointer" }} title="Klik untuk lihat detail harian">
                        <td style={{ ...td, textAlign: "left", fontWeight: 700 }}>
                          {labelOf(code)} <span style={{ fontSize: 10, color: "var(--text3)", fontWeight: 500 }}>{code}</span>
                        </td>
                        <td style={{ ...td, color: "var(--text3)" }}>{fmt(last?.target)}</td>
                        {matrixDates.map(d => {
                          const r = byDate.get(d)
                          return (
                            <td key={d} style={td}>
                              {r ? (
                                <>
                                  <div style={{ fontWeight: 600 }}>{fmt(r.nilai)}</div>
                                  <div style={{ fontSize: 10 }}><DeltaBadge value={r.dNilai} code={code} /></div>
                                  <div style={{ fontSize: 10, color: "var(--text3)" }}>{r.persen === null ? "" : `${fmt(r.persen)}%`}</div>
                                </>
                              ) : <span style={{ color: "var(--text3)" }}>—</span>}
                            </td>
                          )
                        })}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
