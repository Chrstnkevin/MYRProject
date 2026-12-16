"use client"
// Verifikasi Fileset (dashboard) — diminta user: upload 1 Excel "Form
// Request Fileset" APA ADANYA (output dari /landing/req-fileset ATAU
// dari proses manual lain — formatnya TERNYATA variatif di real-world,
// BUKAN cuma stock-minus PCODE/STOCK, lihat contoh user "Delete Farcndn
// karena paycode blank" yang nunjuk DOCNO/INVNO) + upload fileset .7z
// (auto-decrypt lewat relay ops-agent ke "All About Fileset" --
// dikonfirmasi dari tes live Vercel, situs ini connect timeout kalau
// dipanggil langsung dari IP datacenter Vercel, lihat ops-agent/src/
// ssqaapp.js) → AI baca bebas isi Excel (Keterangan + data pendukung)
// dibanding ke SQL fileset, 1 verdict keseluruhan.
//
// SEBELUMNYA coba wajibin upload 3 file txt EDI Stock Begin + scan
// terstruktur (ClassifiedRow[]) — KETERLALU SEMPIT buat kasus nyata,
// dan terlalu banyak langkah (dikeluhkan user). Excel-nya sekarang
// dibaca APA ADANYA (semua sheet jadi teks) via XLSX.read client-side
// (pola sama kayak master-data/page.tsx dkk), bukan di-parse ke struktur
// kaku — AI yang nalar isinya, bukan field-matching kita.
import { useState, useCallback } from "react"
import { FileSpreadsheet, FileArchive, Sparkles, Upload } from "lucide-react"

interface CompareResult { verdict: "MATCH" | "MISMATCH" | "TIDAK_YAKIN"; ringkasan: string; detail: string }
const VERDICT_LABEL: Record<CompareResult["verdict"], string> = { MATCH: "✅ Match", MISMATCH: "❌ Mismatch", TIDAK_YAKIN: "⚠️ Tidak Yakin" }
const VERDICT_COLOR: Record<CompareResult["verdict"], string> = { MATCH: "#16A34A", MISMATCH: "#DC2626", TIDAK_YAKIN: "#D97706" }
const VERDICT_BG: Record<CompareResult["verdict"], string> = { MATCH: "#16A34A1A", MISMATCH: "#DC26261A", TIDAK_YAKIN: "#D977061A" }

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  let binary = ""
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

// Baca SEMUA sheet Excel apa adanya jadi teks (bukan parse ke struktur
// kaku) — dicap per-sheet biar nggak jebol token limit AI kalau ada
// sheet dump data ratusan baris (lihat contoh user: "Edi FARCNDN" 165
// baris raw EDI dump).
async function workbookToText(file: File): Promise<string> {
  const XLSX = await import("xlsx")
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: "array" })
  const ROW_CAP = 60
  const parts: string[] = []
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName]
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false }) as unknown[][]
    const nonEmpty = rows.filter(r => r.some(c => String(c ?? "").trim() !== ""))
    const capped = nonEmpty.slice(0, ROW_CAP)
    parts.push(`=== Sheet: ${sheetName} (${nonEmpty.length} baris berisi data) ===`)
    parts.push(capped.map(r => r.map(c => String(c ?? "")).join(" | ")).join("\n"))
    if (nonEmpty.length > capped.length) parts.push(`... (${nonEmpty.length - capped.length} baris lagi dipotong, nggak ikut dikirim ke AI)`)
  }
  return parts.join("\n\n")
}

function Dropzone({ icon, label, hint, accept, fileName, busy, onFile }: {
  icon: React.ReactNode; label: string; hint: string; accept: string
  fileName: string; busy: boolean; onFile: (f: File) => void
}) {
  const [dragOver, setDragOver] = useState(false)
  return (
    <div
      onDragOver={e => { e.preventDefault(); setDragOver(true) }}
      onDragLeave={() => setDragOver(false)}
      onDrop={e => {
        e.preventDefault(); setDragOver(false)
        const f = e.dataTransfer.files?.[0]
        if (f) onFile(f)
      }}
      style={{
        position: "relative", border: `2px dashed ${dragOver ? "var(--accent, #7C3AED)" : "var(--border)"}`,
        borderRadius: 12, padding: "28px 16px", textAlign: "center",
        background: dragOver ? "var(--accent-10, rgba(124,58,237,0.06))" : "var(--surface2)",
        transition: "border-color .15s, background .15s",
      }}
    >
      <input type="file" accept={accept} onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f) }}
        style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, pointerEvents: "none" }}>
        {icon}
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>{label}</div>
        <div style={{ fontSize: 11, color: "var(--text3)" }}>
          {busy ? "Memproses..." : fileName || hint}
        </div>
      </div>
    </div>
  )
}

export default function VerifyFilesetPage() {
  const [excelName, setExcelName] = useState("")
  const [excelText, setExcelText] = useState("")
  const [excelBusy, setExcelBusy] = useState(false)
  const [excelError, setExcelError] = useState("")

  const [filesetName, setFilesetName] = useState("")
  const [decryptedText, setDecryptedText] = useState("")
  const [decryptBusy, setDecryptBusy] = useState(false)
  const [decryptError, setDecryptError] = useState("")

  const [comparing, setComparing] = useState(false)
  const [compareError, setCompareError] = useState("")
  const [result, setResult] = useState<CompareResult | null>(null)

  const handleExcel = useCallback(async (file: File) => {
    setExcelError(""); setExcelText(""); setResult(null); setExcelBusy(true)
    try {
      const text = await workbookToText(file)
      setExcelText(text); setExcelName(file.name)
    } catch (e) {
      setExcelError(e instanceof Error ? e.message : "Gagal baca Excel")
    }
    setExcelBusy(false)
  }, [])

  const handleFileset = useCallback(async (file: File) => {
    setDecryptError(""); setDecryptedText(""); setResult(null); setDecryptBusy(true)
    try {
      const base64 = await fileToBase64(file)
      const res = await fetch("/api/fileset-verify/decrypt", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base64 }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Gagal decrypt fileset")
      setDecryptedText(data.text || "")
      setFilesetName(data.name || file.name)
    } catch (e) {
      setDecryptError(e instanceof Error ? e.message : "Gagal decrypt fileset")
    }
    setDecryptBusy(false)
  }, [])

  const compare = useCallback(async () => {
    if (!excelText.trim() || !decryptedText.trim()) return
    setCompareError(""); setComparing(true); setResult(null)
    try {
      const res = await fetch("/api/fileset-verify/compare", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ excelText, sqlText: decryptedText }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Gagal compare")
      setResult(data)
    } catch (e) {
      setCompareError(e instanceof Error ? e.message : "Gagal compare")
    }
    setComparing(false)
  }, [excelText, decryptedText])

  const cardStyle: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12 }
  const btnPrimary: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700, padding: "10px 20px", borderRadius: 10, border: "none", background: "var(--accent, #7C3AED)", color: "#fff", cursor: "pointer" }

  const ready = !!excelText.trim() && !!decryptedText.trim()

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "20px 24px" }}>
      <div>
        <h1 style={{ fontSize: 17, fontWeight: 800, color: "var(--text)" }}>Verifikasi Fileset</h1>
        <p style={{ fontSize: 12, color: "var(--text3)" }}>Upload Excel Request Fileset + fileset .7z balikan DEV, AI cek apakah fileset-nya beneran nyelesein request-nya.</p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 16 }}>
        <div style={cardStyle}>
          <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>1. Excel Request Fileset</div>
          <Dropzone icon={<FileSpreadsheet size={28} style={{ color: "var(--text3)" }} />}
            label="Drag & drop atau klik" hint=".xls / .xlsx" accept=".xls,.xlsx"
            fileName={excelName} busy={excelBusy} onFile={handleExcel} />
          {excelError && <div style={{ color: "#DC2626", fontSize: 12 }}>{excelError}</div>}
        </div>

        <div style={cardStyle}>
          <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>2. Fileset (.7z) — Auto-Decrypt</div>
          <Dropzone icon={<FileArchive size={28} style={{ color: "var(--text3)" }} />}
            label="Drag & drop atau klik" hint=".7z" accept=".7z"
            fileName={filesetName} busy={decryptBusy} onFile={handleFileset} />
          {decryptError && <div style={{ color: "#DC2626", fontSize: 12 }}>{decryptError}</div>}
        </div>
      </div>

      <div style={cardStyle}>
        <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>3. Verifikasi dengan AI</div>
        <p style={{ fontSize: 12, color: "var(--text3)" }}><strong>Ini bantuan AI, bukan jaminan pasti benar</strong> — tetap cek manual buat koreksi yang kritikal.</p>
        {compareError && <div style={{ color: "#DC2626", fontSize: 12 }}>{compareError}</div>}
        <button onClick={compare} disabled={comparing || !ready} style={{ ...btnPrimary, width: "fit-content", opacity: comparing || !ready ? 0.5 : 1 }}>
          <Sparkles size={14} /> {comparing ? "AI lagi cek..." : "Verifikasi dengan AI"}
        </button>
        {!ready && !comparing && (
          <p style={{ fontSize: 11, color: "var(--text3)", display: "flex", alignItems: "center", gap: 4 }}><Upload size={11} /> Upload Excel & fileset dulu di atas.</p>
        )}

        {result && (
          <div style={{ background: VERDICT_BG[result.verdict], borderRadius: 10, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ color: VERDICT_COLOR[result.verdict], fontWeight: 800, fontSize: 14 }}>{VERDICT_LABEL[result.verdict]}</span>
            <p style={{ fontSize: 13, color: "var(--text)", fontWeight: 600 }}>{result.ringkasan}</p>
            <p style={{ fontSize: 12, color: "var(--text2)" }}>{result.detail}</p>
          </div>
        )}
      </div>
    </div>
  )
}
