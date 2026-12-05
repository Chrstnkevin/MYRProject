import { NextRequest, NextResponse } from "next/server"

interface ChatMessage { role: "user" | "assistant"; content: string }

// "Kenapa ini terjadi?" + chat follow-up di panel Analisa Error (halaman
// Error Debugger PHI) -- pola sama kayak review-document/chat/route.ts,
// cuma system prompt-nya diganti buat konteks log error Java/SQL.
export async function POST(req: NextRequest) {
  const { logLines, serviceLabel, messages } = (await req.json().catch(() => ({}))) as {
    logLines?: string[]; serviceLabel?: string; messages?: ChatMessage[]
  }
  if (!Array.isArray(logLines) || logLines.length === 0) {
    return NextResponse.json({ error: "Belum ada log yang dipilih/di-scan" }, { status: 400 })
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    return NextResponse.json({ error: "Missing messages" }, { status: 400 })
  }

  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) return NextResponse.json({ error: "GROQ_API_KEY not configured" }, { status: 500 })

  // Dibatasi biar nggak kebanyakan token kalau user scan ribuan baris --
  // ambil 200 baris TERAKHIR aja (paling relevan/terbaru).
  const logContext = logLines.slice(-200).join("\n")
  const systemPrompt = `Kamu asisten debugging buat tim engineering internal Mayora, nganalisa log aplikasi Java (Hibernate/SQL) dari service "${serviceLabel || "tidak diketahui"}". Jelasin ke orang yang baca log ini KENAPA error/SQL itu terjadi, dalam Bahasa Indonesia yang gampang dipahami (bukan ngulang istilah teknis doang) -- fokus ke akar masalah & saran perbaikan singkat kalau bisa. Kalau log-nya nggak jelas/kurang konteks buat disimpulkan, bilang terus terang apa yang masih kurang, jangan ngarang kesimpulan.

LOG (baris terbaru di bawah):
${logContext}`

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "openai/gpt-oss-120b",
      messages: [{ role: "system", content: systemPrompt }, ...messages],
      temperature: 0.3,
      max_tokens: 1536,
    }),
  })

  const data = await res.json()
  if (!res.ok) return NextResponse.json({ error: data.error?.message || "Groq API error" }, { status: res.status })

  const reply = data.choices?.[0]?.message?.content?.trim() || ""
  return NextResponse.json({ reply })
}
