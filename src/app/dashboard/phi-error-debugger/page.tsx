"use client"
// Error Debugger PHI -- nyontoh tool internal serupa (dtdaily/Apache
// Dashboard punya user, dipakai buat Indonesia): pilih cabang/VM distributor
// PHI -> scan log Java/Hibernate -> toggle SQL debug sementara -> analisa
// AI kenapa errornya terjadi. BEDA dari semua fitur lain di MYRProject:
// ini satu-satunya yang nyentuh VM/server langsung (lewat SSH), bukan cuma
// HTTP API biasa -- lihat ops-agent/README.md buat arsitektur lengkapnya
// (Vercel TIDAK bisa nembus VPN kantor, jadi ada "ops-agent" kecil yang
// jalan di komputer kantor sebagai jembatan; Vercel/Supabase nggak pernah
// pegang kredensial SSH apapun).
import { useState, useEffect, useCallback, useRef } from "react"
import { Bug, Search, Play, RefreshCw, Trash2, Sparkles, RotateCcw, Square } from "lucide-react"

interface ServiceDef { key: string; label: string }
interface DebugTarget {
  id: string
  adp_code: string
  distributor_name: string
  agent_vm_key: string
  environment_label: string
  services: ServiceDef[]
}
interface ChatMessage { role: "user" | "assistant"; content: string }

type Mode = "error" | "error_sql" | "all"
const MODE_TABS: { key: Mode; label: string }[] = [
  { key: "error", label: "Error" },
  { key: "error_sql", label: "Error & SQL" },
  { key: "all", label: "Semua Log" },
]

const DEBUG_DURATION_MS = 5 * 60 * 1000

function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, "0")}`
}

export default function PhiErrorDebuggerPage() {
  const [targets, setTargets] = useState<DebugTarget[]>([])
  const [loadingTargets, setLoadingTargets] = useState(true)
  const [targetId, setTargetId] = useState("")
  const [serviceKey, setServiceKey] = useState("")

  const [statusRaw, setStatusRaw] = useState<string>("")
  const [statusErr, setStatusErr] = useState<string>("")
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const [mode, setMode] = useState<Mode>("error_sql")
  const [search, setSearch] = useState("")
  const [onlySchema, setOnlySchema] = useState(true)
  const [autoScroll, setAutoScroll] = useState(true)
  const [logLines, setLogLines] = useState<string[]>([])
  const [scanning, setScanning] = useState(false)
  const [scanErr, setScanErr] = useState("")

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [analyzing, setAnalyzing] = useState(false)
  const [question, setQuestion] = useState("")

  const logBoxRef = useRef<HTMLDivElement>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const target = targets.find(t => t.id === targetId) || null
  const service = target?.services.find(s => s.key === serviceKey) || null

  useEffect(() => {
    fetch("/api/phi-debug/targets")
      .then(r => r.json())
      .then(d => {
        if (d.error) { setStatusErr(d.error); return }
        setTargets(d.targets || [])
        if (d.targets?.[0]) {
          setTargetId(d.targets[0].id)
          setServiceKey(d.targets[0].services?.[0]?.key || "")
        }
      })
      .catch(e => setStatusErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoadingTargets(false))
  }, [])

  // Tick tiap detik buat countdown "Mulai Debug" -- murni display, bukan
  // yang nentuin kapan beneran revert (itu tanggung jawab ops-agent sendiri,
  // lihat ops-agent/src/sessions.js, biar tahan walau tab ini ditutup).
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const loadStatus = useCallback(async () => {
    if (!targetId || !serviceKey) return
    setStatusErr("")
    try {
      const res = await fetch("/api/phi-debug/session", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId, serviceKey, action: "status" }),
      })
      const text = await res.text()
      let data: { raw?: string; session?: { active: boolean; expiresAt?: number }; error?: string }
      try { data = JSON.parse(text) } catch { throw new Error(`Respons bukan JSON — HTTP ${res.status}`) }
      if (!res.ok) throw new Error(data.error || "Gagal baca status")
      setStatusRaw(data.raw || "")
      setSessionExpiresAt(data.session?.active ? data.session.expiresAt || null : null)
    } catch (e) {
      setStatusErr(e instanceof Error ? e.message : String(e))
    }
  }, [targetId, serviceKey])

  useEffect(() => { loadStatus() }, [loadStatus])

  const runScan = useCallback(async () => {
    if (!targetId || !serviceKey) return
    setScanning(true); setScanErr("")
    try {
      const res = await fetch("/api/phi-debug/scan", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId, serviceKey, mode, search, lines: 500 }),
      })
      const text = await res.text()
      let data: { lines?: string[]; error?: string }
      try { data = JSON.parse(text) } catch { throw new Error(`Respons bukan JSON — HTTP ${res.status}`) }
      if (!res.ok) throw new Error(data.error || "Scan gagal")
      const schemaFilter = onlySchema && target ? target.agent_vm_key : null
      const lines = (data.lines || []).filter(l => !schemaFilter || l.includes(schemaFilter))
      setLogLines(lines)
      if (autoScroll) requestAnimationFrame(() => { if (logBoxRef.current) logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight })
    } catch (e) {
      setScanErr(e instanceof Error ? e.message : String(e))
    }
    setScanning(false)
  }, [targetId, serviceKey, mode, search, onlySchema, target, autoScroll])

  async function handleStartDebug() {
    if (!targetId || !serviceKey) return
    setStatusErr("")
    try {
      const res = await fetch("/api/phi-debug/session", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId, serviceKey, action: "start" }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Gagal mulai debug")
      setSessionExpiresAt(data.expiresAt)
      await runScan()
      // Polling tiap 5 detik selama sesi aktif -- biar Console Log keliatan
      // "live" walau Vercel sendiri stateless (nggak ada websocket/tail asli).
      if (pollRef.current) clearInterval(pollRef.current)
      pollRef.current = setInterval(runScan, 5000)
      setTimeout(() => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null } }, DEBUG_DURATION_MS + 2000)
    } catch (e) {
      setStatusErr(e instanceof Error ? e.message : String(e))
    }
  }

  async function handleStopDebug() {
    if (!targetId || !serviceKey) return
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
    try {
      await fetch("/api/phi-debug/session", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId, serviceKey, action: "stop" }),
      })
    } catch { /* biarin, status bakal ke-refresh di loadStatus berikutnya */ }
    setSessionExpiresAt(null)
    loadStatus()
  }

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current) }, [])

  const errorLineCount = logLines.filter(l => /\b(ERROR|FATAL|Exception)\b/.test(l)).length

  async function askAi(q: string) {
    if (!q.trim() || logLines.length === 0) return
    setAnalyzing(true)
    const nextMessages: ChatMessage[] = [...messages, { role: "user", content: q }]
    setMessages(nextMessages)
    setQuestion("")
    try {
      const res = await fetch("/api/phi-debug/analyze", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logLines, serviceLabel: service?.label, messages: nextMessages }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Analisa gagal")
      setMessages(m => [...m, { role: "assistant", content: data.reply }])
    } catch (e) {
      setMessages(m => [...m, { role: "assistant", content: `⚠️ ${e instanceof Error ? e.message : String(e)}` }])
    }
    setAnalyzing(false)
  }

  const debugActive = !!sessionExpiresAt && sessionExpiresAt > now

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "20px 24px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ display: "grid", placeItems: "center", width: 36, height: 36, borderRadius: 10, background: "var(--accent-10, rgba(124,58,237,0.1))", color: "var(--accent, #7C3AED)" }}>
          <Bug size={18} />
        </div>
        <div>
          <h1 style={{ fontSize: 17, fontWeight: 800, color: "var(--text)" }}>Error Debugger PHI</h1>
          <p style={{ fontSize: 11, color: "var(--text3)" }}>Scan log &amp; toggle SQL debug VM distributor PHI, lalu analisa errornya pakai AI.</p>
        </div>
      </div>

      {statusErr && !target && (
        <div style={{ background: "#FEE2E2", color: "#991B1B", borderRadius: 10, padding: "10px 14px", fontSize: 12 }}>{statusErr}</div>
      )}

      {/* Target Service */}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>Target Service</div>
        {loadingTargets ? (
          <div style={{ fontSize: 12, color: "var(--text3)" }}>Memuat daftar cabang...</div>
        ) : targets.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--text3)" }}>
            Belum ada target terdaftar di tabel <code>phi_debug_targets</code>. Tambahkan dulu lewat Supabase SQL Editor (lihat <code>ops-agent/README.md</code>).
          </div>
        ) : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 12 }}>
              <div>
                <label style={{ fontSize: 10, fontWeight: 600, color: "var(--text3)", display: "block", marginBottom: 4 }}>Cabang</label>
                <select value={targetId} onChange={e => { setTargetId(e.target.value); const t = targets.find(x => x.id === e.target.value); setServiceKey(t?.services?.[0]?.key || "") }}
                  style={{ width: "100%", height: 36, borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text)", padding: "0 10px", fontSize: 12 }}>
                  {targets.map(t => (
                    <option key={t.id} value={t.id}>{t.distributor_name} ({t.agent_vm_key})</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 10, fontWeight: 600, color: "var(--text3)", display: "block", marginBottom: 4 }}>Service</label>
                <select value={serviceKey} onChange={e => setServiceKey(e.target.value)} disabled={!target?.services?.length}
                  style={{ width: "100%", height: 36, borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text)", padding: "0 10px", fontSize: 12 }}>
                  {(target?.services || []).map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, background: "var(--surface2)", borderRadius: 10, padding: "10px 12px" }}>
              <span style={{ fontSize: 11, color: "var(--text3)" }}>Level Saat Ini:</span>
              <span style={{ fontFamily: "monospace", fontSize: 11, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, padding: "2px 8px", color: "var(--text)" }}>
                {statusRaw || "—"}
              </span>
              {debugActive && (
                <span style={{ fontSize: 11, fontWeight: 700, color: "#D97706" }}>🔴 Debug aktif — balik normal otomatis dalam {fmtCountdown(sessionExpiresAt! - now)}</span>
              )}
              <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                <button onClick={runScan} disabled={scanning || !serviceKey} style={btnSecondary}>
                  <Search size={13} /> Scan Log
                </button>
                {debugActive ? (
                  <button onClick={handleStopDebug} style={{ ...btnPrimary, background: "#DC2626" }}>
                    <Square size={13} /> Stop Debug
                  </button>
                ) : (
                  <button onClick={handleStartDebug} disabled={!serviceKey} style={btnPrimary}>
                    <Play size={13} /> Mulai Debug (5m)
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "7fr 5fr", gap: 16, alignItems: "start" }}>
        {/* Console Log */}
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, display: "flex", flexDirection: "column", height: 640, overflow: "hidden" }}>
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 12, color: "var(--text)" }}>Console Log</strong>
              <span style={{ fontSize: 10, background: "var(--surface2)", border: "1px solid var(--border)", borderRadius: 6, padding: "1px 7px", fontFamily: "monospace" }}>{logLines.length} baris</span>
              <label style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "var(--text3)", cursor: "pointer" }}>
                <input type="checkbox" checked={onlySchema} onChange={e => setOnlySchema(e.target.checked)} /> Hanya {target?.agent_vm_key || "schema"}
              </label>
              <button onClick={() => setLogLines([])} style={btnGhost}><Trash2 size={12} /> Clear</button>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {MODE_TABS.map(t => (
                <button key={t.key} onClick={() => setMode(t.key)}
                  style={{ fontSize: 11, padding: "4px 10px", borderRadius: 7, border: "1px solid var(--border)", background: mode === t.key ? "var(--accent, #7C3AED)" : "var(--surface2)", color: mode === t.key ? "#fff" : "var(--text2)", cursor: "pointer", fontWeight: 600 }}>
                  {t.label}{t.key === "error" ? ` (${errorLineCount})` : ""}
                </button>
              ))}
              <div style={{ position: "relative", flex: "1 1 160px", minWidth: 140 }}>
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari log..."
                  style={{ width: "100%", height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text)", padding: "0 10px", fontSize: 11 }} />
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "var(--text3)", cursor: "pointer" }}>
                <input type="checkbox" checked={autoScroll} onChange={e => setAutoScroll(e.target.checked)} /> Auto-scroll
              </label>
            </div>
          </div>
          <div ref={logBoxRef} style={{ flex: 1, overflowY: "auto", padding: "10px 14px", fontFamily: "monospace", fontSize: 11, lineHeight: 1.6, color: "var(--text2)" }}>
            {scanErr && <div style={{ color: "#DC2626", marginBottom: 8 }}>{scanErr}</div>}
            {logLines.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 6, color: "var(--text3)" }}>
                <RefreshCw size={24} style={{ opacity: 0.4 }} />
                <p style={{ fontWeight: 600, color: "var(--text)" }}>Belum ada log</p>
                <p style={{ fontSize: 11 }}>Klik Scan Log atau Mulai Debug.</p>
              </div>
            ) : logLines.map((l, i) => (
              <div key={i} style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", color: /\b(ERROR|FATAL|Exception)\b/.test(l) ? "#DC2626" : undefined }}>{l}</div>
            ))}
          </div>
        </div>

        {/* Analisa Error */}
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, display: "flex", flexDirection: "column", height: 640, overflow: "hidden" }}>
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={15} style={{ color: "var(--accent, #7C3AED)" }} />
            <div>
              <strong style={{ fontSize: 12, color: "var(--text)" }}>Analisa Error</strong>
              <div style={{ fontSize: 10, color: "var(--text3)", fontFamily: "monospace" }}>{target?.agent_vm_key} · {service?.label}</div>
            </div>
            <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
              <button onClick={() => askAi("Kenapa error ini terjadi?")} disabled={analyzing || logLines.length === 0} style={btnPrimary}>
                <Sparkles size={12} /> Kenapa ini terjadi?
              </button>
              <button onClick={() => setMessages([])} title="Reset percakapan AI" style={btnGhost}><RotateCcw size={12} /></button>
            </div>
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: "14px", display: "flex", flexDirection: "column", gap: 10 }}>
            {messages.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 6, textAlign: "center", color: "var(--text3)" }}>
                <p style={{ fontWeight: 600, color: "var(--text)" }}>Belum ada analisa aktif</p>
                <p style={{ fontSize: 11, maxWidth: 220 }}>Scan log atau mulai debug di panel kiri, lalu klik &quot;Kenapa ini terjadi?&quot;.</p>
              </div>
            ) : messages.map((m, i) => (
              <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "85%", background: m.role === "user" ? "var(--accent, #7C3AED)" : "var(--surface2)", color: m.role === "user" ? "#fff" : "var(--text)", borderRadius: 10, padding: "8px 12px", fontSize: 12, whiteSpace: "pre-wrap" }}>
                {m.content}
              </div>
            ))}
            {analyzing && <div style={{ fontSize: 11, color: "var(--text3)" }}>Menganalisa...</div>}
          </div>
          <form onSubmit={e => { e.preventDefault(); askAi(question) }} style={{ borderTop: "1px solid var(--border)", padding: 10, display: "flex", gap: 8 }}>
            <input value={question} onChange={e => setQuestion(e.target.value)} placeholder="Ask something.."
              style={{ flex: 1, height: 32, borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text)", padding: "0 10px", fontSize: 12 }} />
            <button type="submit" disabled={analyzing || !question.trim() || logLines.length === 0} style={btnPrimary}>Kirim</button>
          </form>
        </div>
      </div>
    </div>
  )
}

const btnPrimary: React.CSSProperties = { display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, padding: "6px 12px", borderRadius: 8, border: "none", background: "var(--accent, #7C3AED)", color: "#fff", cursor: "pointer" }
const btnSecondary: React.CSSProperties = { display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, padding: "6px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", cursor: "pointer" }
const btnGhost: React.CSSProperties = { display: "flex", alignItems: "center", gap: 4, fontSize: 11, padding: "4px 8px", borderRadius: 7, border: "none", background: "transparent", color: "var(--text3)", cursor: "pointer" }
