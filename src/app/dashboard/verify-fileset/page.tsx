"use client"
// Verifikasi Fileset (dashboard) — diminta user: upload fileset .7z
// mentah (yang didapat dari tim DEV) → auto-decrypt lewat panggilan
// LANGSUNG server Vercel ke "All About Fileset" (ss-qa-app.mayora.co.id/
// web-fileset — reachable dari internet, lihat src/lib/ssqaappAuth.ts)
// → AI bandingin ke daftar stock-minus yang di-scan dari 3 file txt EDI
// Stock Begin. BEDA dari /landing/req-fileset (yang masih perlu decrypt
// MANUAL dulu lewat tool itu baru paste teksnya) — di sini dekripsinya
// OTOMATIS, nggak perlu buka tab lain.
import { useState, useCallback } from "react"
import { FileArchive, Sparkles, RefreshCw } from "lucide-react"
import {
  parseMainTxt, parseTambahanTxt, parseVanTxt,
  scanMinusMain, scanMinusTambahan, scanMinusKanvas,
  type ClassifiedRow as Row, type GudangType,
} from "@/lib/reqFileSetCore"

type Verdict = "MATCH" | "MISMATCH" | "TIDAK_YAKIN"
interface VerifyResult { index: number; verdict: Verdict; alasan: string }
const VERDICT_LABEL: Record<Verdict, string> = { MATCH: "✅ Match", MISMATCH: "❌ Mismatch", TIDAK_YAKIN: "⚠️ Tidak Yakin" }
const VERDICT_COLOR: Record<Verdict, string> = { MATCH: "#16A34A", MISMATCH: "#DC2626", TIDAK_YAKIN: "#D97706" }
const TYPE_LABEL: Record<GudangType, string> = { MAIN: "WH MAIN", TAMBAHAN: "WH TAMBAHAN", KANVAS: "WH KANVAS", UNKNOWN: "? Tidak dikenali" }
const TYPE_COLOR: Record<GudangType, string> = { MAIN: "#1E88E5", TAMBAHAN: "#FB8C00", KANVAS: "#8B5CF6", UNKNOWN: "#DC2626" }

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  let binary = ""
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

export default function VerifyFilesetPage() {
  const [mainFile, setMainFile] = useState<File | null>(null)
  const [tambahanFile, setTambahanFile] = useState<File | null>(null)
  const [vanFile, setVanFile] = useState<File | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState("")

  const [decrypting, setDecrypting] = useState(false)
  const [decryptError, setDecryptError] = useState("")
  const [decryptedText, setDecryptedText] = useState("")
  const [decryptedName, setDecryptedName] = useState("")

  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState("")
  const [verdicts, setVerdicts] = useState<VerifyResult[] | null>(null)

  const scan = useCallback(async () => {
    if (!mainFile || !tambahanFile || !vanFile) { setScanError("Upload ketiga file txt dulu (Main, Tambahan, Van)"); return }
    setScanError(""); setScanning(true)
    try {
      const [mainTxt, tambahanTxt, vanTxt] = await Promise.all([mainFile.text(), tambahanFile.text(), vanFile.text()])
      setRows([
        ...scanMinusMain(parseMainTxt(mainTxt)),
        ...scanMinusTambahan(parseTambahanTxt(tambahanTxt)),
        ...scanMinusKanvas(parseVanTxt(vanTxt)),
      ])
    } catch {
      setScanError("Gagal scan file txt — pastikan format & header kolomnya sesuai (PCODE|TIPE|BEGDATE|STOCK|...)")
    }
    setScanning(false)
  }, [mainFile, tambahanFile, vanFile])

  const decryptFileset = useCallback(async (file: File) => {
    setDecryptError(""); setDecryptedText(""); setDecryptedName(""); setDecrypting(true)
    try {
      const base64 = await fileToBase64(file)
      const res = await fetch("/api/fileset-verify/decrypt", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base64 }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Gagal decrypt fileset")
      setDecryptedText(data.text || "")
      setDecryptedName(data.name || file.name)
    } catch (e) {
      setDecryptError(e instanceof Error ? e.message : "Gagal decrypt fileset")
    }
    setDecrypting(false)
  }, [])

  const verify = useCallback(async () => {
    if (!rows.length) { setVerifyError("Scan stock minus dulu di Step 1"); return }
    if (!decryptedText.trim()) { setVerifyError("Upload & decrypt fileset dulu di Step 2"); return }
    setVerifyError(""); setVerifying(true); setVerdicts(null)
    try {
      const res = await fetch("/api/req-fileset/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, sqlText: decryptedText }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Gagal verifikasi")
      setVerdicts(data.verdicts || [])
    } catch (e) {
      setVerifyError(e instanceof Error ? e.message : "Gagal verifikasi")
    }
    setVerifying(false)
  }, [rows, decryptedText])

  const cardStyle: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12 }
  const btnPrimary: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, padding: "8px 16px", borderRadius: 8, border: "none", background: "var(--accent, #7C3AED)", color: "#fff", cursor: "pointer" }
  const fileInputStyle: React.CSSProperties = { fontSize: 12, color: "var(--text2)" }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "20px 24px" }}>
      <div>
        <h1 style={{ fontSize: 17, fontWeight: 800, color: "var(--text)" }}>Verifikasi Fileset</h1>
        <p style={{ fontSize: 12, color: "var(--text3)" }}>Scan stock minus dari EDI Stock Begin, upload fileset .7z balikan DEV (auto-decrypt), lalu AI cek apakah fileset-nya beneran nyelesein koreksinya.</p>
      </div>

      {/* Step 1 */}
      <div style={cardStyle}>
        <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>1. Scan Stock Minus (3 file txt EDI Stock Begin)</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: "var(--text3)", display: "block", marginBottom: 4 }}>Main (WH MAIN)</label>
            <input type="file" accept=".txt" onChange={e => setMainFile(e.target.files?.[0] || null)} style={fileInputStyle} />
          </div>
          <div>
            <label style={{ fontSize: 11, color: "var(--text3)", display: "block", marginBottom: 4 }}>Gd Tambahan (WH TAMBAHAN)</label>
            <input type="file" accept=".txt" onChange={e => setTambahanFile(e.target.files?.[0] || null)} style={fileInputStyle} />
          </div>
          <div>
            <label style={{ fontSize: 11, color: "var(--text3)", display: "block", marginBottom: 4 }}>Van (WH KANVAS)</label>
            <input type="file" accept=".txt" onChange={e => setVanFile(e.target.files?.[0] || null)} style={fileInputStyle} />
          </div>
        </div>
        {scanError && <div style={{ color: "#DC2626", fontSize: 12 }}>{scanError}</div>}
        <button onClick={scan} disabled={scanning || !mainFile || !tambahanFile || !vanFile} style={{ ...btnPrimary, width: "fit-content", opacity: scanning || !mainFile || !tambahanFile || !vanFile ? 0.5 : 1 }}>
          <RefreshCw size={13} /> {scanning ? "Scanning..." : "Scan Stock Minus"}
        </button>
        {rows.length > 0 && (
          <div style={{ overflowX: "auto", maxHeight: 280, overflowY: "auto" }}>
            <p style={{ fontSize: 12, color: "var(--text3)", marginBottom: 8 }}>Ditemukan <strong>{rows.length}</strong> baris stock minus.</p>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ position: "sticky", top: 0, background: "var(--surface2)", textAlign: "left" }}>
                  <th style={{ padding: "6px 8px" }}>Gudang</th>
                  <th style={{ padding: "6px 8px" }}>PCODE</th>
                  <th style={{ padding: "6px 8px", textAlign: "right" }}>Minus</th>
                  <th style={{ padding: "6px 8px" }}>Tab</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={{ padding: "5px 8px", color: "var(--text2)" }}>{r.gudang}</td>
                    <td style={{ padding: "5px 8px", color: "var(--text2)" }}>{r.pcode}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: "var(--text2)" }}>{r.minus}</td>
                    <td style={{ padding: "5px 8px", color: TYPE_COLOR[r.type], fontWeight: 700 }}>{TYPE_LABEL[r.type]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Step 2 */}
      <div style={cardStyle}>
        <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>2. Upload Fileset (.7z) — Auto-Decrypt</div>
        <p style={{ fontSize: 12, color: "var(--text3)" }}>File .7z dikirim lewat ops-agent ke &quot;All About Fileset&quot; buat didekripsi otomatis — nggak perlu buka tab lain manual.</p>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <input type="file" accept=".7z" onChange={e => { const f = e.target.files?.[0]; if (f) decryptFileset(f) }} style={fileInputStyle} />
          {decrypting && <span style={{ fontSize: 12, color: "var(--text3)" }}>Decrypting...</span>}
        </div>
        {decryptError && <div style={{ color: "#DC2626", fontSize: 12 }}>{decryptError}</div>}
        {decryptedText && (
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
              <FileArchive size={13} style={{ color: "var(--text3)" }} />
              <span style={{ fontSize: 12, color: "var(--text2)", fontWeight: 600 }}>{decryptedName}</span>
            </div>
            <textarea readOnly value={decryptedText} rows={8}
              style={{ width: "100%", boxSizing: "border-box", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text2)", padding: "8px 10px", fontFamily: "monospace", fontSize: 11, resize: "vertical" }} />
          </div>
        )}
      </div>

      {/* Step 3 */}
      <div style={cardStyle}>
        <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>3. Verifikasi dengan AI</div>
        <p style={{ fontSize: 12, color: "var(--text3)" }}><strong>Ini bantuan AI, bukan jaminan pasti benar</strong> — tetap cek manual buat koreksi yang kritikal.</p>
        {verifyError && <div style={{ color: "#DC2626", fontSize: 12 }}>{verifyError}</div>}
        <button onClick={verify} disabled={verifying || !rows.length || !decryptedText.trim()} style={{ ...btnPrimary, width: "fit-content", opacity: verifying || !rows.length || !decryptedText.trim() ? 0.5 : 1 }}>
          <Sparkles size={13} /> {verifying ? "AI lagi cek..." : "Verifikasi dengan AI"}
        </button>

        {verdicts && (
          <div style={{ overflowX: "auto" }}>
            <p style={{ fontSize: 12, color: "var(--text3)", marginBottom: 8 }}>
              {verdicts.filter(v => v.verdict === "MATCH").length}/{verdicts.length} permintaan kebaca MATCH ke fileset ini.
            </p>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "2px solid var(--border)" }}>
                  <th style={{ padding: "6px 8px" }}>Gudang</th>
                  <th style={{ padding: "6px 8px" }}>PCODE</th>
                  <th style={{ padding: "6px 8px" }}>Tab</th>
                  <th style={{ padding: "6px 8px" }}>Verdict</th>
                  <th style={{ padding: "6px 8px" }}>Alasan AI</th>
                </tr>
              </thead>
              <tbody>
                {verdicts.map(v => {
                  const row = rows[v.index]
                  if (!row) return null
                  return (
                    <tr key={v.index} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "6px 8px", color: "var(--text2)" }}>{row.gudang}</td>
                      <td style={{ padding: "6px 8px", color: "var(--text2)" }}>{row.pcode}</td>
                      <td style={{ padding: "6px 8px", color: TYPE_COLOR[row.type], fontWeight: 700 }}>{TYPE_LABEL[row.type]}</td>
                      <td style={{ padding: "6px 8px" }}>
                        <span style={{ color: VERDICT_COLOR[v.verdict], fontWeight: 700 }}>{VERDICT_LABEL[v.verdict]}</span>
                      </td>
                      <td style={{ padding: "6px 8px", color: "var(--text3)" }}>{v.alasan}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
