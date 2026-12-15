// Helper manggil "ops-agent" (service kecil di komputer/server kantor,
// lihat ops-agent/README.md) dari API route Vercel. Agent itu yang
// beneran SSH ke VM PHI -- Vercel cuma nerusin request lewat HTTPS +
// shared secret, nggak pernah pegang kredensial SSH apapun.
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
