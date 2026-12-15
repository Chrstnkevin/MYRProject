// Helper manggil "ops-agent" (service kecil di komputer/server kantor,
// lihat ops-agent/README.md) dari API route Vercel. Awalnya dibikin
// khusus buat Error Debugger PHI (SSH ke VM PHI yang VPN-only), SEKARANG
// dipakai juga buat relay Logix (ops-agent/src/logix.js — Logix nge-
// reset koneksi dari IP Vercel, aman dari IP mesin kantor) — nama file
// digeneralisir dari "phiDebugAgent" jadi "opsAgent" karena udah dipakai
// lebih dari 1 fitur. Prinsipnya sama: Vercel nggak pernah pegang
// kredensial/koneksi sensitif apapun langsung, cuma nerusin lewat HTTPS
// + shared secret ke agent yang jalan di jaringan terpercaya.
export class AgentUnavailableError extends Error {}

export async function callAgent<T>(path: string, body: unknown): Promise<T> {
  const baseUrl = process.env.PHI_AGENT_BASE_URL
  const secret = process.env.PHI_AGENT_SECRET
  if (!baseUrl || !secret) {
    throw new AgentUnavailableError(
      "Ops-agent belum dikonfigurasi (env var PHI_AGENT_BASE_URL / PHI_AGENT_SECRET belum di-set di Vercel) -- lihat ops-agent/README.md."
    )
  }

  let res: Response
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Agent-Secret": secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    })
  } catch (e) {
    throw new AgentUnavailableError(
      `Nggak bisa konek ke ops-agent (kemungkinan komputer kantor lagi mati/tunnel putus): ${e instanceof Error ? e.message : String(e)}`
    )
  }

  const text = await res.text()
  let data: T & { error?: string }
  try { data = JSON.parse(text) } catch {
    throw new AgentUnavailableError(`Respons ops-agent bukan JSON (HTTP ${res.status}) -- cek proses agent di komputer kantor.`)
  }
  if (!res.ok) throw new Error(data.error || `Ops-agent error (HTTP ${res.status})`)
  return data
}
