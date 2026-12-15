import { NextRequest, NextResponse } from "next/server"
import { extractJsonObject } from "@/lib/reqFileSetCore"

// Bandingin 1 file Request Fileset (Excel apa adanya -- udah dibaca jadi
// teks di client, lihat page.tsx workbookToText()) ke 1 fileset SQL hasil
// decrypt -- satu verdict buat keseluruhan case (BEDA dari
// /api/req-fileset/verify yang per-baris stock-minus terstruktur, karena
// Excel request di real-world TERNYATA jauh lebih variatif dari sekadar
// PCODE/STOCK -- lihat contoh user: "Delete Farcndn karena paycode
// blank" yang nunjuk DOCNO/INVNO spesifik, bukan stock). AI baca bebas
// dari teks Excel (header "Keterangan" + sheet data pendukung apapun
// isinya) dibanding ke SQL fileset, penalaran bebas bukan field-matching.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { excelText, sqlText } = body as { excelText?: string; sqlText?: string }
  if (!excelText || !excelText.trim()) return NextResponse.json({ error: "Excel request belum diupload" }, { status: 400 })
  if (!sqlText || !sqlText.trim()) return NextResponse.json({ error: "Fileset belum di-decrypt" }, { status: 400 })

  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) return NextResponse.json({ error: "GROQ_API_KEY not configured" }, { status: 500 })

  const systemPrompt = `Kamu asisten QA tim support Mayora. User kasih 2 hal:
1. ISI EXCEL "Form Request Fileset" -- biasanya ada sheet header berisi "Keterangan" (deskripsi masalah/request apa yang diminta, kadang nyebut DOCNO/INVNO/PCODE spesifik), plus sheet lain berisi data pendukung (dump tabel EDI dkk).
2. SQL hasil fileset balikan tim DEV (sudah di-decrypt).

Tugas kamu: baca KETERANGAN di Excel itu (request-nya minta apa), lalu tentuin apakah SQL yang dikasih BENERAN ngatasin permintaan itu. SQL fix DEV TIDAK SELALU literal nyebut identifier yang sama persis kayak di Excel (kadang DEV DELETE/UPDATE row lain yang secara efek sama aja nyelesein masalahnya) -- pakai penalaran bisnis, bukan cuma cocokin teks. Kalau informasinya kurang buat mastiin, jangan maksa nebak.

Balikin HANYA JSON object murni (tanpa markdown/code fence, tanpa teks lain):
{"verdict":"MATCH"|"MISMATCH"|"TIDAK_YAKIN","ringkasan":"<1 kalimat kesimpulan>","detail":"<2-4 kalimat penjelasan, sebut identifier konkret yang kamu bandingin kalau ada>"}`

  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "openai/gpt-oss-120b",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `ISI EXCEL REQUEST:\n${excelText.slice(0, 15000)}\n\nSQL FILESET:\n${sqlText.slice(0, 15000)}` },
      ],
      temperature: 0,
      max_tokens: 1500,
    }),
  })

  const data = await response.json()
  if (!response.ok) return NextResponse.json({ error: data.error?.message || "Groq API error" }, { status: response.status })

  const text = (data.choices?.[0]?.message?.content || "").trim()
  const jsonStr = extractJsonObject(text)
  if (!jsonStr) return NextResponse.json({ error: "Model tidak mengembalikan JSON valid", raw: text }, { status: 502 })

  let result: { verdict: "MATCH" | "MISMATCH" | "TIDAK_YAKIN"; ringkasan: string; detail: string }
  try {
    result = JSON.parse(jsonStr)
  } catch {
    return NextResponse.json({ error: "Gagal parse JSON dari model", raw: text }, { status: 502 })
  }

  return NextResponse.json(result)
}
