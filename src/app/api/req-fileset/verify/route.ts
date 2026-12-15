import { NextRequest, NextResponse } from "next/server"
import { extractJsonArray, type ClassifiedRow } from "@/lib/reqFileSetCore"

// "Verifikasi Fileset" (Step 3 di /landing/req-fileset, diminta user) —
// bandingin baris stock-minus yang udah di-scan (Step 2, ClassifiedRow[])
// ke isi SQL fileset balikan dari tim DEV (sudah di-decrypt MANUAL lewat
// tool internal "All About Fileset" (ss-qa-app.mayora.co.id/web-fileset/)
// -- isi fileset asli TERENKRIPSI dan kuncinya BUKAN punya kita, jadi
// user paste/upload teks SQL yang SUDAH plaintext ke sini, bukan file
// .7z mentah).
//
// PENTING: SQL fix DEV TIDAK SELALU literal nyebut PCODE/SLSNO di WHERE
// clause-nya (kadang DEV DELETE record order yang jadi akar masalah,
// bukan langsung UPDATE angka stock) -- makanya ini butuh AI buat
// penalaran, bukan sekadar string-match PCODE ke teks SQL.
function describeExpected(row: ClassifiedRow): string {
  if (row.type === "MAIN") return `WH MAIN — PCODE ${row.pcode}: stock harus dikoreksi naik sebesar ${Math.abs(row.minus)} (nggak ada syarat lokasi/gudang)`
  if (row.type === "TAMBAHAN") return `WH TAMBAHAN — Kode Gudang ${row.gudang}, PCODE ${row.pcode}: stock harus dikoreksi naik sebesar ${Math.abs(row.minus)}`
  if (row.type === "KANVAS") return `WH KANVAS — SLSNO ${row.gudang}, PCODE ${row.pcode}: stock harus dikoreksi naik sebesar ${Math.abs(row.minus)}`
  return `Tipe tidak dikenali — Gudang ${row.gudang}, PCODE ${row.pcode}: minus ${row.minus}`
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { rows, sqlText } = body as { rows?: ClassifiedRow[]; sqlText?: string }
  if (!Array.isArray(rows) || rows.length === 0) return NextResponse.json({ error: "Belum ada baris stock minus (scan dulu di Step 2)" }, { status: 400 })
  if (!sqlText || !sqlText.trim()) return NextResponse.json({ error: "SQL fileset belum diisi" }, { status: 400 })

  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) return NextResponse.json({ error: "GROQ_API_KEY not configured" }, { status: 500 })

  const requestList = rows.map((r, i) => `${i}. ${describeExpected(r)}`).join("\n")
  const systemPrompt = `Kamu asisten QA tim support Mayora. User punya daftar PERMINTAAN KOREKSI STOCK (hasil scan EDI, lihat di bawah) dan SQL hasil fileset balikan tim DEV (sudah di-decrypt). Tugas kamu: buat TIAP permintaan, tentuin apakah SQL yang dikasih BENERAN mengatasi permintaan itu.

SQL fix DEV TIDAK SELALU literal nyebut PCODE/SLSNO/kode gudang di WHERE clause-nya (kadang DEV DELETE record order/transaksi yang jadi akar masalah, bukan langsung UPDATE angka stock) — pakai penalaran bisnis/konteks, bukan cuma cocokin teks doang. Kalau dari SQL yang dikasih nggak cukup informasi buat mastiin, JANGAN maksa nebak MATCH/MISMATCH — jawab "TIDAK_YAKIN" + jelasin apa yang kurang.

Balikin HANYA JSON array murni (tanpa markdown/code fence, tanpa penjelasan di luar JSON), 1 objek per permintaan, urutan index SAMA PERSIS kayak daftar yang dikasih:
[{"index":<angka>,"verdict":"MATCH"|"MISMATCH"|"TIDAK_YAKIN","alasan":"<1-2 kalimat Bahasa Indonesia>"}]

DAFTAR PERMINTAAN:
${requestList}`

  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "openai/gpt-oss-120b",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `SQL FILESET:\n${sqlText.slice(0, 20000)}` },
      ],
      temperature: 0,
      max_tokens: 4000,
    }),
  })

  const data = await response.json()
  if (!response.ok) return NextResponse.json({ error: data.error?.message || "Groq API error" }, { status: response.status })

  const text = (data.choices?.[0]?.message?.content || "").trim()
  const jsonStr = extractJsonArray(text)
  if (!jsonStr) return NextResponse.json({ error: "Model tidak mengembalikan JSON valid", raw: text }, { status: 502 })

  let verdicts: { index: number; verdict: "MATCH" | "MISMATCH" | "TIDAK_YAKIN"; alasan: string }[]
  try {
    verdicts = JSON.parse(jsonStr)
  } catch {
    return NextResponse.json({ error: "Gagal parse JSON dari model", raw: text }, { status: 502 })
  }

  return NextResponse.json({ verdicts })
}
