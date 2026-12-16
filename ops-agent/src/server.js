import "dotenv/config"
import express from "express"
import { execOnTarget, shQuote } from "./ssh.js"
import { getService } from "./config.js"
import { startSession, stopSession, isActive, restoreSessionsOnBoot } from "./sessions.js"
import { decryptFileset } from "./ssqaapp.js"

const app = express()
// default express.json() limit (100kb) kekecilan buat body base64 isi
// file .7z (lihat /fileset/decrypt) -- dinaikin ke 25mb.
app.use(express.json({ limit: "25mb" }))

const PORT = process.env.PORT || 8787
const AGENT_SECRET = process.env.AGENT_SECRET

if (!AGENT_SECRET) {
  console.error("AGENT_SECRET belum di-set di .env -- agent TOLAK start (lihat .env.example).")
  process.exit(1)
}

// Nggak butuh auth -- cuma dipakai cek tunnel/proses hidup, nggak
// ngebocorin info apapun soal target/VM.
app.get("/health", (_req, res) => res.json({ ok: true }))

app.use((req, res, next) => {
  if (req.headers["x-agent-secret"] !== AGENT_SECRET) {
    return res.status(401).json({ error: "Unauthorized" })
  }
  next()
})

function asyncHandler(fn) {
  return (req, res) => fn(req, res).catch(e => res.status(500).json({ error: e.message }))
}

const MAX_TAIL_LINES = 2000 // cap keras, cegah 1 request narik file log raksasa

// Narik N baris terakhir dari logPath yang SUDAH DIKONFIG di targets.json
// -- "lines" dari request DIBATASI angka (bukan string bebas), nggak
// pernah masuk jadi bagian command shell. Filter error/SQL/search TIDAK
// dilakukan di sini (dilakukan di Next.js API route, lihat
// src/app/api/phi-debug/scan/route.ts) -- agent cuma narik baris mentah.
app.post("/scan", asyncHandler(async (req, res) => {
  const { targetKey, serviceKey, lines } = req.body || {}
  if (!targetKey || !serviceKey) return res.status(400).json({ error: "targetKey & serviceKey wajib" })
  const n = Math.min(MAX_TAIL_LINES, Math.max(1, Number(lines) || 500))
  const { target, service } = getService(targetKey, serviceKey)
  const { stdout, stderr, code } = await execOnTarget(target, `tail -n ${n} ${shQuote(service.logPath)}`)
  if (code !== 0) return res.status(502).json({ error: `tail gagal (exit ${code}): ${stderr || "unknown"}` })
  res.json({ raw: stdout })
}))

// Baca level log SAAT INI (jalanin statusCmd yang dikonfig) -- murni
// read-only, dipakai nampilin badge "SQL: INFO" dkk di UI.
app.post("/status", asyncHandler(async (req, res) => {
  const { targetKey, serviceKey } = req.body || {}
  if (!targetKey || !serviceKey) return res.status(400).json({ error: "targetKey & serviceKey wajib" })
  const { target, service } = getService(targetKey, serviceKey)
  const { stdout, stderr, code } = await execOnTarget(target, service.statusCmd)
  const session = isActive(targetKey, serviceKey)
  if (code !== 0) return res.status(502).json({ error: `statusCmd gagal (exit ${code}): ${stderr || "unknown"}`, session })
  res.json({ raw: stdout.trim(), session })
}))

const MAX_DURATION_MS = 15 * 60 * 1000 // 15 menit -- batas atas keras, FE defaultnya 5 menit

app.post("/debug/start", asyncHandler(async (req, res) => {
  const { targetKey, serviceKey, durationMs } = req.body || {}
  if (!targetKey || !serviceKey) return res.status(400).json({ error: "targetKey & serviceKey wajib" })
  const dur = Math.min(MAX_DURATION_MS, Math.max(30_000, Number(durationMs) || 5 * 60 * 1000))
  const { expiresAt } = await startSession(targetKey, serviceKey, dur)
  res.json({ ok: true, expiresAt })
}))

app.post("/debug/stop", asyncHandler(async (req, res) => {
  const { targetKey, serviceKey } = req.body || {}
  if (!targetKey || !serviceKey) return res.status(400).json({ error: "targetKey & serviceKey wajib" })
  await stopSession(targetKey, serviceKey)
  res.json({ ok: true })
}))

// Relay "All About Fileset" (lihat ssqaapp.js) -- login + extract7z
// doang (scope dipersempit, diminta user), BUKAN replikasi fitur Bank/
// Run Query (yang butuh akses database tiap VM distributor). Dipakai
// lagi setelah kebukti dari tes live Vercel: situs ini reachable dari
// WiFi/internet biasa TAPI nge-timeout (UND_ERR_CONNECT_TIMEOUT) kalau
// dipanggil dari IP datacenter Vercel -- sama persis pola Logix.
app.post("/fileset/decrypt", asyncHandler(async (req, res) => {
  const { base64 } = req.body || {}
  if (!base64) return res.status(400).json({ error: "base64 wajib diisi" })
  const result = await decryptFileset(base64)
  res.json({ ok: true, ...result })
}))

restoreSessionsOnBoot()

app.listen(PORT, () => {
  console.log(`[ops-agent] listening on :${PORT}`)
})
