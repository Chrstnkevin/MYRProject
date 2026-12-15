"use client"
import { useState, useCallback } from "react"
import PasswordGate from "../PasswordGate"
import LandingNav from "../components/LandingNav"
import { parseMainTxt, parseTambahanTxt, parseVanTxt, scanMinusMain, scanMinusTambahan, scanMinusKanvas, type ClassifiedRow as Row, type GudangType } from "@/lib/reqFileSetCore"

type Verdict = "MATCH" | "MISMATCH" | "TIDAK_YAKIN"
interface VerifyResult { index: number; verdict: Verdict; alasan: string }
const VERDICT_LABEL: Record<Verdict, string> = { MATCH: "✅ Match", MISMATCH: "❌ Mismatch", TIDAK_YAKIN: "⚠️ Tidak Yakin" }
const VERDICT_COLOR: Record<Verdict, string> = { MATCH: "#2d6a4f", MISMATCH: "#DC2626", TIDAK_YAKIN: "#D97706" }
const VERDICT_BG: Record<Verdict, string> = { MATCH: "#2d6a4f14", MISMATCH: "#DC262614", TIDAK_YAKIN: "#D9770614" }

const C = { primary: "#E8381A", dark: "#111111", gray: "#6B7280", grayLight: "#F4F4F2", border: "rgba(0,0,0,0.08)", green: "#2d6a4f", red: "#DC2626" }

const TYPE_LABEL: Record<GudangType, string> = { MAIN: "WH MAIN", TAMBAHAN: "WH TAMBAHAN", KANVAS: "WH KANVAS", UNKNOWN: "? Tidak dikenali" }
const TYPE_COLOR: Record<GudangType, string> = { MAIN: "#1E88E5", TAMBAHAN: "#FB8C00", KANVAS: "#8B5CF6", UNKNOWN: "#DC2626" }

const DEFAULT_KETERANGAN = `Negative Stocks
  - Negative stocks upon EOD Report

Tolong buat update tipe 1 menjadi tipe 2 karena kepentok stock minus. Samakan stock yang ada di tipe 2 menjadi sama dengan tipe 1. buat dalam NON VM`

function todayIso() { return new Date().toISOString().slice(0, 10) }

export default function ReqFilesetPage() {
  const [mainFile, setMainFile] = useState<File | null>(null)
  const [tambahanFile, setTambahanFile] = useState<File | null>(null)
  const [vanFile, setVanFile] = useState<File | null>(null)

  const [tanggalRequest, setTanggalRequest] = useState(todayIso())
  const [picRequest, setPicRequest] = useState("")
  const [kodeSubdist, setKodeSubdist] = useState("")
  const [tanggalGudang, setTanggalGudang] = useState(todayIso())
  const [keterangan, setKeterangan] = useState(DEFAULT_KETERANGAN)

  const [rows, setRows] = useState<Row[]>([])
  const [scanning, setScanning] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState("")
  const [scanned, setScanned] = useState(false)

  // Step 3 — Verifikasi Fileset (diminta user): SQL hasil fileset DEV
  // (SUDAH di-decrypt manual lewat tool internal "All About Fileset",
  // kita nggak pegang kunci dekripsinya) dibandingin ke `rows` hasil scan
  // Step 2 pakai AI, lihat /api/req-fileset/verify.
  const [sqlText, setSqlText] = useState("")
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState("")
  const [verdicts, setVerdicts] = useState<VerifyResult[] | null>(null)

  const scan = useCallback(async () => {
    if (!mainFile || !tambahanFile || !vanFile) { setError("Upload ketiga file txt dulu (Main, Tambahan, Van)"); return }
    setError(""); setScanning(true)
    try {
      const [mainTxt, tambahanTxt, vanTxt] = await Promise.all([mainFile.text(), tambahanFile.text(), vanFile.text()])
      const mainRows = scanMinusMain(parseMainTxt(mainTxt))
      const tambahanRows = scanMinusTambahan(parseTambahanTxt(tambahanTxt))
      const kanvasRows = scanMinusKanvas(parseVanTxt(vanTxt))
      setRows([...mainRows, ...tambahanRows, ...kanvasRows])
      setScanned(true)
    } catch {
      setError("Gagal scan file txt — pastikan format & header kolomnya sesuai (PCODE|TIPE|BEGDATE|STOCK|...)")
    } finally {
      setScanning(false)
    }
  }, [mainFile, tambahanFile, vanFile])

  const updateRow = (i: number, patch: Partial<Row>) => setRows(rs => rs.map((r, idx) => idx === i ? { ...r, ...patch } : r))
  const removeRow = (i: number) => setRows(rs => rs.filter((_, idx) => idx !== i))
  const addRow = () => setRows(rs => [...rs, { gudang: "", pcode: "", minus: 0, type: "MAIN" }])

  const generate = useCallback(async () => {
    if (!mainFile || !tambahanFile || !vanFile) { setError("Upload ketiga file txt dulu (Main, Tambahan, Van)"); return }
    if (!rows.length) { setError("Belum ada baris stock minus untuk diproses — klik \"Scan Stock Minus\" dulu"); return }
    setError(""); setGenerating(true)
    try {
      const [mainTxt, tambahanTxt, vanTxt] = await Promise.all([mainFile.text(), tambahanFile.text(), vanFile.text()])
      const res = await fetch("/api/req-fileset/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          header: { tanggalRequest, picRequest, kodeSubdist, tanggalGudang, keterangan },
          rows, mainTxt, tambahanTxt, vanTxt,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Gagal generate Excel")
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `Form_Request_Fileset_${kodeSubdist || "ADP"}_${tanggalGudang.replaceAll("-", "")}.xlsx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal generate Excel")
    } finally {
      setGenerating(false)
    }
  }, [mainFile, tambahanFile, vanFile, rows, tanggalRequest, picRequest, kodeSubdist, tanggalGudang, keterangan])

  const verify = useCallback(async () => {
    if (!rows.length) { setVerifyError("Belum ada baris stock minus — scan dulu di Step 2"); return }
    if (!sqlText.trim()) { setVerifyError("Paste/upload dulu SQL fileset yang sudah di-decrypt"); return }
    setVerifyError(""); setVerifying(true); setVerdicts(null)
    try {
      const res = await fetch("/api/req-fileset/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, sqlText }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Gagal verifikasi")
      setVerdicts(data.verdicts || [])
    } catch (e) {
      setVerifyError(e instanceof Error ? e.message : "Gagal verifikasi")
    } finally {
      setVerifying(false)
    }
  }, [rows, sqlText])

  const handleSqlFile = async (file: File) => setSqlText(await file.text())

  const inputStyle: React.CSSProperties = { width: "100%", padding: "10px 12px", borderRadius: 10, border: `1.5px solid ${C.border}`, fontSize: 14, fontFamily: "inherit", boxSizing: "border-box" }
  const labelStyle: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: C.gray, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6, display: "block" }
  const cardStyle: React.CSSProperties = { background: "white", borderRadius: 18, padding: 24, border: `1px solid ${C.border}`, boxShadow: "0 2px 12px rgba(0,0,0,.04)" }

  return (
    <div style={{ fontFamily: "'DM Sans',sans-serif", color: C.dark, background: C.grayLight, minHeight: "100vh" }}>
      <PasswordGate />
      <LandingNav />
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "clamp(96px,12vw,120px) clamp(16px,4vw,24px) 60px" }}>
        <div style={{ marginBottom: 28 }}>
          <div style={{ display: "inline-block", background: `${C.primary}12`, borderRadius: 99, padding: "5px 16px", fontSize: 12, fontWeight: 700, color: C.primary, letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 12 }}>Tools</div>
          <h1 style={{ fontSize: "clamp(24px,3vw,32px)", fontWeight: 800, marginBottom: 8 }}>Form Request File Set (FS)</h1>
          <p style={{ color: C.gray, fontSize: 14, lineHeight: 1.6 }}>Upload 3 file txt EDI Stock Begin (Main, Tambahan, Van) — otomatis di-scan cari semua PCODE yang STOCK tipe 2-nya lebih kecil dari tipe 1 (stock minus), lalu langsung diolah jadi 1 file Excel Form Request Fileset. Step 1-2 tanpa AI, tanpa disimpan ke database — Step 3 (opsional) pakai AI buat bantu verifikasi fileset balikan DEV.</p>
        </div>

        {error && <div style={{ background: "#FEF2F2", border: `1px solid ${C.red}30`, color: C.red, borderRadius: 12, padding: "12px 16px", marginBottom: 20, fontSize: 13, fontWeight: 600, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{error}</div>}

        {/* Header form */}
        <div style={{ ...cardStyle, marginBottom: 20 }}>
          <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 16 }}>1. Data Request</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 16, marginBottom: 16 }}>
            <div>
              <label style={labelStyle}>Tanggal Request</label>
              <input type="date" value={tanggalRequest} onChange={e => setTanggalRequest(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>PIC Request</label>
              <input value={picRequest} onChange={e => setPicRequest(e.target.value)} placeholder="mis. JKT" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Kode Subdist (ADP)</label>
              <input value={kodeSubdist} onChange={e => setKodeSubdist(e.target.value)} placeholder="mis. 200015" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Tanggal Gudang (WH Date)</label>
              <input type="date" value={tanggalGudang} onChange={e => setTanggalGudang(e.target.value)} style={inputStyle} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Keterangan</label>
            <textarea value={keterangan} onChange={e => setKeterangan(e.target.value)} rows={5} style={{ ...inputStyle, resize: "vertical", fontFamily: "inherit" }} />
          </div>
        </div>

        {/* Txt uploads + scan */}
        <div style={{ ...cardStyle, marginBottom: 20 }}>
          <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 4 }}>2. File EDI Stock Begin (.txt)</div>
          <p style={{ color: C.gray, fontSize: 13, marginBottom: 14 }}>Upload ketiga file, lalu klik &quot;Scan Stock Minus&quot; — sistem cari otomatis semua PCODE(+lokasi) yang STOCK tipe 2 &lt; tipe 1 di tanggal yang sama.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 16, marginBottom: 16 }}>
            <div>
              <label style={labelStyle}>Main (WH MAIN)</label>
              <input type="file" accept=".txt" onChange={e => { setMainFile(e.target.files?.[0] || null); setScanned(false) }} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Gd Tambahan (WH TAMBAHAN)</label>
              <input type="file" accept=".txt" onChange={e => { setTambahanFile(e.target.files?.[0] || null); setScanned(false) }} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Van (WH KANVAS)</label>
              <input type="file" accept=".txt" onChange={e => { setVanFile(e.target.files?.[0] || null); setScanned(false) }} style={inputStyle} />
            </div>
          </div>
          <button onClick={scan} disabled={!mainFile || !tambahanFile || !vanFile || scanning}
            style={{ background: C.primary, color: "white", border: "none", borderRadius: 10, padding: "10px 20px", fontSize: 14, fontWeight: 700, cursor: mainFile && tambahanFile && vanFile && !scanning ? "pointer" : "not-allowed", opacity: mainFile && tambahanFile && vanFile && !scanning ? 1 : 0.5 }}>
            {scanning ? "Scanning..." : "Scan Stock Minus"}
          </button>

          {scanned && (
            <div style={{ marginTop: 20, overflowX: "auto" }}>
              <p style={{ fontSize: 13, color: C.gray, marginBottom: 10 }}>Ditemukan <strong>{rows.length}</strong> baris stock minus. Cek/koreksi manual kalau perlu sebelum generate.</p>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: `2px solid ${C.border}` }}>
                    <th style={{ textAlign: "left", padding: "6px 8px" }}>Gudang</th>
                    <th style={{ textAlign: "left", padding: "6px 8px" }}>PCODE</th>
                    <th style={{ textAlign: "right", padding: "6px 8px" }}>Minus</th>
                    <th style={{ textAlign: "left", padding: "6px 8px" }}>Tab Tujuan</th>
                    <th style={{ padding: "6px 8px" }}></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} style={{ borderBottom: `1px solid ${C.border}` }}>
                      <td style={{ padding: "4px 8px" }}><input value={r.gudang} onChange={e => updateRow(i, { gudang: e.target.value })} style={{ ...inputStyle, padding: "6px 8px" }} /></td>
                      <td style={{ padding: "4px 8px" }}><input value={r.pcode} onChange={e => updateRow(i, { pcode: e.target.value })} style={{ ...inputStyle, padding: "6px 8px" }} /></td>
                      <td style={{ padding: "4px 8px" }}><input type="number" value={r.minus} onChange={e => updateRow(i, { minus: Number(e.target.value) })} style={{ ...inputStyle, padding: "6px 8px", textAlign: "right" }} /></td>
                      <td style={{ padding: "4px 8px" }}>
                        <select value={r.type} onChange={e => updateRow(i, { type: e.target.value as GudangType })}
                          style={{ ...inputStyle, padding: "6px 8px", color: TYPE_COLOR[r.type], fontWeight: 700 }}>
                          {(["MAIN", "TAMBAHAN", "KANVAS", "UNKNOWN"] as GudangType[]).map(t => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                        </select>
                      </td>
                      <td style={{ padding: "4px 8px" }}>
                        <button onClick={() => removeRow(i)} style={{ background: "none", border: "none", color: C.red, cursor: "pointer", fontSize: 16 }} title="Hapus baris">✕</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button onClick={addRow} style={{ marginTop: 10, background: "none", border: `1.5px dashed ${C.border}`, borderRadius: 10, padding: "8px 16px", fontSize: 13, fontWeight: 600, color: C.gray, cursor: "pointer" }}>+ Tambah baris manual</button>
            </div>
          )}
        </div>

        {/* Generate */}
        <button onClick={generate} disabled={generating || !rows.length}
          style={{ width: "100%", background: C.green, color: "white", border: "none", borderRadius: 12, padding: "16px", fontSize: 15, fontWeight: 800, cursor: !generating && rows.length ? "pointer" : "not-allowed", opacity: !generating && rows.length ? 1 : 0.5, boxShadow: "0 8px 24px rgba(45,106,79,.3)" }}>
          {generating ? "Menyusun file Excel..." : "Generate & Download Excel"}
        </button>

        {/* Step 3 — Verifikasi Fileset (AI) */}
        {rows.length > 0 && (
          <div style={{ ...cardStyle, marginTop: 20 }}>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 4 }}>3. Verifikasi Fileset (AI) — Opsional</div>
            <p style={{ color: C.gray, fontSize: 13, marginBottom: 14 }}>
              Setelah tim DEV balikin fileset koreksi, dekripsi dulu manual lewat tool internal <strong>&quot;All About Fileset&quot;</strong> (kita nggak pegang kunci dekripsinya), lalu paste/upload hasil SQL plaintext-nya di sini — AI bakal cek per baris stock minus di atas, apakah SQL-nya beneran ngatasin permintaan itu. <strong>Ini bantuan AI, bukan jaminan pasti benar</strong> — tetap cek manual buat koreksi yang kritikal.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 12, alignItems: "start", marginBottom: 14 }}>
              <textarea value={sqlText} onChange={e => setSqlText(e.target.value)} rows={6} placeholder="Paste SQL hasil decrypt fileset di sini, mis.&#10;DELETE FROM ftable175 WHERE SLSNO = '400049' AND ORDERNO = '47540767';"
                style={{ ...inputStyle, resize: "vertical", fontFamily: "'Consolas','Menlo',monospace", fontSize: 13 }} />
              <div>
                <label style={{ ...labelStyle, marginBottom: 6 }}>atau upload .sql/.txt</label>
                <input type="file" accept=".sql,.txt" onChange={e => { const f = e.target.files?.[0]; if (f) handleSqlFile(f) }} style={{ fontSize: 13 }} />
              </div>
            </div>

            {verifyError && <div style={{ background: "#FEF2F2", border: `1px solid ${C.red}30`, color: C.red, borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 13, fontWeight: 600 }}>{verifyError}</div>}

            <button onClick={verify} disabled={verifying || !sqlText.trim()}
              style={{ background: C.dark, color: "white", border: "none", borderRadius: 10, padding: "10px 20px", fontSize: 14, fontWeight: 700, cursor: !verifying && sqlText.trim() ? "pointer" : "not-allowed", opacity: !verifying && sqlText.trim() ? 1 : 0.5 }}>
              {verifying ? "AI lagi cek..." : "Verifikasi dengan AI"}
            </button>

            {verdicts && (
              <div style={{ marginTop: 18, overflowX: "auto" }}>
                <p style={{ fontSize: 13, color: C.gray, marginBottom: 10 }}>
                  {verdicts.filter(v => v.verdict === "MATCH").length}/{verdicts.length} permintaan kebaca MATCH ke SQL fileset ini.
                </p>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: `2px solid ${C.border}` }}>
                      <th style={{ textAlign: "left", padding: "6px 8px" }}>Gudang</th>
                      <th style={{ textAlign: "left", padding: "6px 8px" }}>PCODE</th>
                      <th style={{ textAlign: "left", padding: "6px 8px" }}>Tab</th>
                      <th style={{ textAlign: "left", padding: "6px 8px" }}>Verdict</th>
                      <th style={{ textAlign: "left", padding: "6px 8px" }}>Alasan AI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {verdicts.map(v => {
                      const row = rows[v.index]
                      if (!row) return null
                      return (
                        <tr key={v.index} style={{ borderBottom: `1px solid ${C.border}` }}>
                          <td style={{ padding: "6px 8px" }}>{row.gudang}</td>
                          <td style={{ padding: "6px 8px" }}>{row.pcode}</td>
                          <td style={{ padding: "6px 8px", color: TYPE_COLOR[row.type], fontWeight: 700 }}>{TYPE_LABEL[row.type]}</td>
                          <td style={{ padding: "6px 8px" }}>
                            <span style={{ background: VERDICT_BG[v.verdict], color: VERDICT_COLOR[v.verdict], padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>{VERDICT_LABEL[v.verdict]}</span>
                          </td>
                          <td style={{ padding: "6px 8px", color: C.gray }}>{v.alasan}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
